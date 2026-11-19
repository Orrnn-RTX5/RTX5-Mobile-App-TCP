// =============================================================================
// FILE: chartSymbolMetadata.ts
//
// Names, groups, flags and logos for trading symbols on the chart. A symbol is the short market
// name the broker uses, such as EURUSD (Euro against US Dollar), XAUUSD (gold in US Dollars) or
// US30 (an index). Brokers often add extra letters (EURUSDm, EURUSD.pro...), so names are first
// cleaned into a "key". This file answers three questions for a symbol:
// - What is its clean key? (resolveChartSymbolKey)
// - Which group does it belong to: FOREX, METAL, CRYPTO, ENERGY, COMMODITY or INDEX?
//   (resolveChartSymbolCategory)
// - What is its readable full name, for example "Euro / US Dollar"? (resolveChartSymbolFullName)
// It also holds lookup tables: currency names, metal names, extra instrument names, flag codes and
// logo links, and the default list of chart symbols. Used by the chart's symbol picker (subtitle
// under each symbol) and the chart header.
// =============================================================================

// Import: the shared check for crypto symbols (Bitcoin, Ethereum...).
import { isCryptoSymbol } from '../../domain/symbols';

// Cleans a broker symbol name into a simple key, so the tables below can find it.
const normalizeChartSymbolKey = (symbol: string): string => {
  // Upper case, and only letters and digits (removes dots, dashes, spaces).
  const compact = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Remove account-type words that brokers add at the end (micro, pro, raw, standard, cent,
  // ECN...).
  const withoutNamedSuffix = compact.replace(/(?:MICRO|PRO|RAW|STD|STP|CENT|ECN)$/i, '');

  // Six letters plus one extra letter, like EURUSDM: if the extra letter is a common broker mark
  // (C, E or M), drop it to get the plain pair.
  if (withoutNamedSuffix.length > 6 && /^[A-Z]{6}[A-Z]$/.test(withoutNamedSuffix)) {
    const suffix = withoutNamedSuffix.slice(-1);
    if (suffix === 'C' || suffix === 'E' || suffix === 'M') {
      return withoutNamedSuffix.slice(0, -1);
    }
  }

  return withoutNamedSuffix;
};

// Readable names for the 3-letter currency codes, used to build pair names like "Euro / Yen".
const CURRENCY_NAMES: Record<string, string> = {
  AUD: 'Australian Dollar',
  BRL: 'Brazilian Real',
  CAD: 'Canadian Dollar',
  CHF: 'Swiss Franc',
  CNH: 'Chinese Yuan',
  CZK: 'Czech Koruna',
  DKK: 'Danish Krone',
  EUR: 'Euro',
  GBP: 'British Pound',
  HKD: 'Hong Kong Dollar',
  HUF: 'Hungarian Forint',
  ILS: 'Israeli Shekel',
  INR: 'Indian Rupee',
  JPY: 'Japanese Yen',
  MXN: 'Mexican Peso',
  NOK: 'Norwegian Krone',
  NZD: 'New Zealand Dollar',
  PLN: 'Polish Zloty',
  RUB: 'Russian Ruble',
  SEK: 'Swedish Krona',
  SGD: 'Singapore Dollar',
  TRY: 'Turkish Lira',
  USD: 'US Dollar',
  ZAR: 'South African Rand',
};

// Every currency the app can pair, so exotic FX (USDZAR, USDSEK, …) is
// recognised as FOREX and gets a readable subtitle. Kept in sync with the
// Quotes-screen classifier (QuotesScreen.tsx FX_CODES).
const FX_CODES = new Set(Object.keys(CURRENCY_NAMES));

// Precious metal codes: XAU gold, XAG silver, XPD palladium, XPT platinum.
// Precious metals keyed by their 3-letter base, plus long-form aliases some
// brokers use. Matched regardless of the quote currency (XAUUSD, XAUEUR, …).
const METAL_NAMES: Record<string, string> = {
  XAU: 'Gold',
  XAG: 'Silver',
  XPD: 'Palladium',
  XPT: 'Platinum',
};

// Long metal names that some brokers use as the symbol (GOLD, SILVER...).
const METAL_ALIASES: Record<string, string> = {
  GOLD: 'Gold',
  SILVER: 'Silver',
  PALLADIUM: 'Palladium',
  PLATINUM: 'Platinum',
};

// A CFD is a contract that follows the price of something (oil, an index...) without owning it.
// Energy CFDs (oil, gas). Checked before the generic index/commodity buckets.
const ENERGY_KEY_RE = /(?:USOIL|UKOIL|BRENT|WTI|NATGAS|NGAS|OIL|GAS)/;

// Soft/agricultural and industrial-metal commodity CFDs.
const COMMODITY_KEY_RE = /(?:COPPER|COFFEE|COCOA|WHEAT|CORN|SUGAR|COTTON|SOYBEAN)/;

// Cash-index CFDs whose ticker carries no digit (rare; the digit test below
// already catches SPX500 / US30 / NAS100 / GER40 / JPN225 / …).
const INDEX_KEY_RE = /(?:INDEX|IDX|DAX|DOW|NASDAQ|NIKKEI|FTSE|CAC|ASX|HANGSENG)/;

// Extended display names for instruments that arrive from the broker catalog
// but are not part of the built-in fallback pairs (SYMBOL_NAMES). Kept separate
// so DEFAULT_CHART_SYMBOLS stays limited to the known FX/metal/crypto pairs.
const EXTENDED_SYMBOL_NAMES: Record<string, string> = {
  // Indices
  SPX500: 'S&P 500 Index',
  US30: 'Dow Jones 30 Index',
  NAS100: 'Nasdaq 100 Index',
  UK100: 'FTSE 100 Index',
  GER40: 'DAX 40 Index',
  FRA40: 'CAC 40 Index',
  JPN225: 'Nikkei 225 Index',
  JP225: 'Nikkei 225 Index',
  AUS200: 'ASX 200 Index',
  HK50: 'Hang Seng Index',

  // Energies
  USOIL: 'US Crude Oil (WTI)',
  UKOIL: 'UK Crude Oil (Brent)',
  NATGAS: 'Natural Gas',
  NGAS: 'Natural Gas',

  // Commodities
  COPPER: 'Copper',
};

// Returns the metal name for a key, or null when it is not a metal. First looks at the 3-letter
// code at the start (XAU...), then at the long names (GOLD...).
const resolveMetalName = (key: string): string | null => {
  const metalCode = key.slice(0, 3);
  if (METAL_NAMES[metalCode]) {
    return METAL_NAMES[metalCode];
  }

  const alias = Object.keys(METAL_ALIASES).find((name) => key.startsWith(name));

  return alias ? METAL_ALIASES[alias] : null;
};

// True for a currency pair: exactly six letters, and both halves are known currencies.
const isForexPairKey = (key: string): boolean =>
  /^[A-Z]{6}$/.test(key) && FX_CODES.has(key.slice(0, 3)) && FX_CODES.has(key.slice(3));

/**
 * Two country flag codes (base, quote) for common currency pairs, shown as a flag icon.
 */
export const SYMBOL_FLAGS: Record<string, [string, string]> = {
  EURUSD: ['eu', 'us'],
  GBPUSD: ['gb', 'us'],
  AUDUSD: ['au', 'us'],
  USDJPY: ['us', 'jp'],
  NZDUSD: ['nz', 'us'],
  USDCAD: ['us', 'ca'],
  EURGBP: ['eu', 'gb'],
  AUDCAD: ['au', 'ca'],
  AUDCHF: ['au', 'ch'],
  AUDJPY: ['au', 'jp'],
};

/**
 * Web image links for symbols that show a logo instead of flags.
 */
export const SYMBOL_LOGOS: Record<string, string> = {
  BTCUSD: 'https://assets.coingecko.com/coins/images/1/small/bitcoin.png',
  XAUUSD: 'https://assets.coingecko.com/coins/images/10481/small/tether-gold.png',
};

/**
 * Full names of the built-in symbols. These are also the default chart symbols.
 */
export const SYMBOL_NAMES: Record<string, string> = {
  AUDCAD: 'Australian Dollar / Canadian Dollar',
  AUDCHF: 'Australian Dollar / Swiss Franc',
  AUDJPY: 'Australian Dollar / Japanese Yen',
  AUDUSD: 'Australian Dollar / US Dollar',
  BTCUSD: 'Bitcoin / US Dollar',
  ETHUSD: 'Ethereum / US Dollar',
  EURGBP: 'Euro / British Pound',
  EURJPY: 'Euro / Japanese Yen',
  EURUSD: 'Euro / US Dollar',
  GBPJPY: 'British Pound / Japanese Yen',
  GBPUSD: 'British Pound / US Dollar',
  NZDUSD: 'New Zealand Dollar / US Dollar',
  USDCAD: 'US Dollar / Canadian Dollar',
  USDCHF: 'US Dollar / Swiss Franc',
  USDJPY: 'US Dollar / Japanese Yen',
  XAGUSD: 'Silver / US Dollar',
  XAUUSD: 'Gold / US Dollar',
  XPDUSD: 'Palladium / US Dollar',
  XPTUSD: 'Platinum / US Dollar',
};

/**
 * The fallback list of chart symbols, used before the broker's own list is loaded.
 */
export const DEFAULT_CHART_SYMBOLS: readonly string[] = Object.freeze(Object.keys(SYMBOL_NAMES));

/**
 * Fixed groups for some symbols. These win over the guessing rules below.
 */
export const SYMBOL_CATEGORY: Record<string, string> = {
  BTCUSD: 'CRYPTO',
  ETHUSD: 'CRYPTO',
  XAGUSD: 'METAL',
  XAUUSD: 'METAL',
  XPDUSD: 'METAL',
  XPTUSD: 'METAL',
};

/**
 * Returns the clean key of a symbol (for example EURUSD for "eurusd.m").
 */
export const resolveChartSymbolKey = (symbol: string): string => normalizeChartSymbolKey(symbol);

/**
 * Returns the group of a symbol (FOREX, METAL, CRYPTO, ENERGY, COMMODITY, INDEX), or null when no
 * rule matches.
 */
export const resolveChartSymbolCategory = (symbol: string): string | null => {
  const key = normalizeChartSymbolKey(symbol);

  // Empty name: no group.
  if (!key) {
    return null;
  }

  // Explicit overrides win (pins a symbol regardless of the heuristics below).
  const knownCategory = SYMBOL_CATEGORY[key];
  if (knownCategory) {
    return knownCategory;
  }

  // Two known currencies: a currency pair.
  // Order matters: FX and precious metals are matched before the broader
  // crypto/energy/commodity/index buckets so a 6-letter pair can never be
  // misread as something else.
  if (isForexPairKey(key)) {
    return 'FOREX';
  }

  // Gold, silver, palladium or platinum.
  if (resolveMetalName(key)) {
    return 'METAL';
  }

  // A crypto coin.
  if (isCryptoSymbol(key)) {
    return 'CRYPTO';
  }

  // Oil or gas.
  if (ENERGY_KEY_RE.test(key)) {
    return 'ENERGY';
  }

  // Other goods such as copper, coffee or wheat.
  if (COMMODITY_KEY_RE.test(key)) {
    return 'COMMODITY';
  }

  // A stock index. Most index names contain a digit (US30, NAS100, GER40).
  if (/\d/.test(key) || INDEX_KEY_RE.test(key)) {
    return 'INDEX';
  }

  return null;
};

/**
 * Returns a readable name for a symbol, such as "Euro / US Dollar" or "Gold / Euro". Falls back to
 * the clean key when nothing better is known.
 */
export const resolveChartSymbolFullName = (symbol: string): string => {
  const key = normalizeChartSymbolKey(symbol);

  // Nothing usable after cleaning: show the name as given.
  if (!key) {
    return symbol;
  }

  // A name from one of the two tables wins.
  const knownName = SYMBOL_NAMES[key] ?? EXTENDED_SYMBOL_NAMES[key];
  if (knownName) {
    return knownName;
  }

  // Metals quoted in any currency (XAUUSD, XAUEUR, GOLD, …).
  const metalName = resolveMetalName(key);
  if (metalName) {
    // Find where the metal part ends, so the rest is the quote currency. With a currency: "Gold /
    // Euro". Without one (just GOLD): "Gold Spot".
    const metalPrefix = METAL_NAMES[key.slice(0, 3)]
      ? key.slice(0, 3)
      : Object.keys(METAL_ALIASES).find((name) => key.startsWith(name)) ?? '';

    const quote = metalPrefix ? key.slice(metalPrefix.length) : '';
    return quote ? `${metalName} / ${CURRENCY_NAMES[quote] ?? quote}` : `${metalName} Spot`;
  }

  // Six letters: treat it as a currency pair and name each half (unknown codes stay as codes).
  if (/^[A-Z]{6}$/.test(key)) {
    const base = key.slice(0, 3);
    const quote = key.slice(3);
    return `${CURRENCY_NAMES[base] ?? base} / ${CURRENCY_NAMES[quote] ?? quote}`;
  }

  // No rule matched: show the clean key.
  return key;
};

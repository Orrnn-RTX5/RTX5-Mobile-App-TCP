// =============================================================================
// FILE: instrumentMeta.ts
//
// What this file does:
// Local (built-in) information about trading instruments, used when the server has not sent its
// own details:
// - Colors for up/down changes and a "+" sign helper.
// - Currency code -> country code table, used to show flag images.
// - Icons for some assets (bitcoin, ether, gold, silver, stock indices).
// - Descriptive info per symbol (name, category, sector, trading hours, ...), with defaults for
//   unknown symbols.
// - Helpers that clean the trading hours text.
//
// Used by: the Quote Details screen, its sub-components, and the quote info launch shell.
// =============================================================================

// Icon set (only its icon name list is used here, for typing).
/**
 * Static instrument metadata, flag mappings, and asset-icon fallbacks for the
 * symbol details screen.
 */
import Ionicons from '@expo/vector-icons/Ionicons';

/**
 * Color for a change value: green when up, red when down, grey when zero.
 */
export const dCol = (c: number, T: any) => c > 0 ? T.up : c < 0 ? T.down : T.textMuted;

/**
 * A "+" sign for positive numbers (negative numbers already have "-").
 */
export const sgn = (c: number) => c > 0 ? '+' : '';

/**
 * Currency code -> two-letter country code for its flag (for example EUR -> eu, USD -> us).
 */
export const CC: Record<string, string> = {
  EUR: 'eu', USD: 'us', GBP: 'gb', JPY: 'jp', CHF: 'ch', AUD: 'au',
  NZD: 'nz', CAD: 'ca', TRY: 'tr', ZAR: 'za', MXN: 'mx', SEK: 'se',
  NOK: 'no', DKK: 'dk', CNH: 'cn', SGD: 'sg', HKD: 'hk', PLN: 'pl',
  HUF: 'hu', CZK: 'cz', ILS: 'il', RUB: 'ru', BRL: 'br', INR: 'in',
};

/**
 * Web address of an 80-pixel-wide flag image for a country code.
 */
export const flagUrl = (cc: string) => `https://flagcdn.com/w80/${cc}.png`;

/**
 * Icons for assets that have no country flag, looked up by the first 3 letters of the symbol:
 * bitcoin, ether, gold and silver, and stock indices (S&P 500, US30, NASDAQ, UK100).
 */
export const ASSET_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  BTC: 'logo-bitcoin', ETH: 'diamond-outline', XAU: 'ellipse', XAG: 'ellipse',
  SPX: 'trending-up', US3: 'trending-up', NAS: 'trending-up', UK1: 'trending-up',
};

/**
 * Descriptive info for one instrument:
 * - name: full name (for example "Gold vs US Dollar").
 * - category / sector: what kind of market it is.
 * - spreadMode: fixed or floating spread.
 * - stopsLevel: minimum distance for SL/TP (stop loss / take profit) in points.
 * - calculation: how profit is calculated (Forex, CFD, Exchange).
 * - chartMode: which price the chart is drawn from (bid or last).
 * - sessions: trading hours per weekday, as [day, hours] pairs.
 */
export type Meta = {
  name: string;
  category: string;
  sector: string;
  spreadMode: string;
  stopsLevel: string;
  calculation: string;
  chartMode: string;
  sessions: Array<[string, string]>;
};

/**
 * Typical forex trading hours used when nothing else is known: from Sunday evening to Friday
 * evening.
 */
export const DEFAULT_SESSIONS: Array<[string, string]> = [
  ['Sunday', '23:05 - 24:00'],
  ['Monday', '00:00 - 24:00'],
  ['Tuesday', '00:00 - 24:00'],
  ['Wednesday', '00:00 - 24:00'],
  ['Thursday', '00:00 - 24:00'],
  ['Friday', '00:00 - 22:59'],
];

/**
 * Known instruments with their own details. Any symbol not listed here gets the defaults in
 * getMeta.
 */
export const META: Record<string, Partial<Meta>> = {
  BTCUSD: { name: 'Bitcoin vs US Dollar', category: 'Crypto', sector: 'Digital Asset', spreadMode: 'Floating', stopsLevel: '0', calculation: 'Exchange', chartMode: 'By Last' },
  XAUUSD: { name: 'Gold vs US Dollar', category: 'Commodity', sector: 'Precious Metal', spreadMode: 'Floating', stopsLevel: '0', calculation: 'CFD', chartMode: 'By Bid' },
};

/**
 * Cleans a trading hours text so it always looks like "00:00 - 24:00": long dashes become a normal
 * dash, spaces around the dash are made equal, and extra spaces are removed.
 */
export const normalizeSessionHours = (hours: string) =>
  hours
    .replace(/–|—|–|—/g, ' - ')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Cleans the hours text of every [day, hours] pair.
 */
export const normalizeTradingSessions = (sessions: Array<[string, string]>) =>
  sessions.map(([day, hours]) => [day, normalizeSessionHours(hours)] as [string, string]);

/**
 * Returns the details for a symbol: the defaults (a currency pair with floating spread and normal
 * forex hours, named "<symbol> Instrument"), with the known values from the table on top, and the
 * hours cleaned.
 */
export function getMeta(sym: string): Meta {
  const base = {
    // Default name: the symbol without a trailing "m" broker suffix, plus " Instrument".
    name: sym.replace(/m$/i, '') + ' Instrument',
    category: 'Major',
    sector: 'Currency',
    spreadMode: 'Floating',
    stopsLevel: '0',
    calculation: 'Forex',
    chartMode: 'By Bid',
    sessions: DEFAULT_SESSIONS,

    // Values from the known table win over the defaults.
    ...META[sym],
  };

  // Return everything with the trading hours cleaned.
  return {
    ...base,
    sessions: normalizeTradingSessions(base.sessions),
  };
}

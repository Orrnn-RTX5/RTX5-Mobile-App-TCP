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
// Used by: MarketStatisticsScreen and QuoteInfoLaunchShell.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import {
  resolveChartSymbolCategory,
  resolveChartSymbolFullName,
  resolveChartSymbolKey,
} from '../chart/chartSymbolMetadata';

export const dCol = (c: number, T: any) => c > 0 ? T.up : c < 0 ? T.down : T.textMuted;

export const sgn = (c: number) => c > 0 ? '+' : '';

export const CC: Record<string, string> = {
  EUR: 'eu', USD: 'us', GBP: 'gb', JPY: 'jp', CHF: 'ch', AUD: 'au',
  NZD: 'nz', CAD: 'ca', TRY: 'tr', ZAR: 'za', MXN: 'mx', SEK: 'se',
  NOK: 'no', DKK: 'dk', CNH: 'cn', SGD: 'sg', HKD: 'hk', PLN: 'pl',
  HUF: 'hu', CZK: 'cz', ILS: 'il', RUB: 'ru', BRL: 'br', INR: 'in',
};

export const flagUrl = (cc: string) => `https://flagcdn.com/w80/${cc}.png`;

export const ASSET_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  BTC: 'logo-bitcoin', ETH: 'diamond-outline', XAU: 'ellipse', XAG: 'ellipse',
  SPX: 'trending-up', US3: 'trending-up', NAS: 'trending-up', UK1: 'trending-up',
};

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

export const DEFAULT_SESSIONS: Array<[string, string]> = [
  ['Sunday', '23:05 - 24:00'],
  ['Monday', '00:00 - 24:00'],
  ['Tuesday', '00:00 - 24:00'],
  ['Wednesday', '00:00 - 24:00'],
  ['Thursday', '00:00 - 24:00'],
  ['Friday', '00:00 - 22:59'],
];

export const META: Record<string, Partial<Meta>> = {
  BTCUSD: { name: 'Bitcoin vs US Dollar', category: 'Crypto', sector: 'Digital Asset', spreadMode: 'Floating', stopsLevel: '0', calculation: 'Exchange', chartMode: 'By Last' },
  XAUUSD: { name: 'Gold vs US Dollar', category: 'Commodity', sector: 'Precious Metal', spreadMode: 'Floating', stopsLevel: '0', calculation: 'CFD', chartMode: 'By Bid' },
};

export const normalizeSessionHours = (hours: string) =>
  hours
    .replace(/–|—|–|—/g, ' - ')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();

export const normalizeTradingSessions = (sessions: Array<[string, string]>) =>
  sessions.map(([day, hours]) => [day, normalizeSessionHours(hours)] as [string, string]);

const MAJOR_FX_KEYS = new Set([
  'EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'NZDUSD',
]);

export function getMeta(sym: string): Meta {
  const key = resolveChartSymbolKey(sym);
  const explicit = META[sym] ?? META[key];
  const resolvedCategory = resolveChartSymbolCategory(sym);
  const resolvedName = resolveChartSymbolFullName(sym);

  const inferredByCategory: Partial<Meta> =
    resolvedCategory === 'CRYPTO'
      ? { category: 'Crypto', sector: 'Digital Asset', calculation: 'Exchange', chartMode: 'By Last' }
      : resolvedCategory === 'METAL'
        ? { category: 'Commodity', sector: 'Precious Metal', calculation: 'CFD', chartMode: 'By Bid' }
        : resolvedCategory === 'ENERGY'
          ? { category: 'Commodity', sector: 'Energy', calculation: 'CFD', chartMode: 'By Bid' }
          : resolvedCategory === 'COMMODITY'
            ? { category: 'Commodity', sector: 'Commodities', calculation: 'CFD', chartMode: 'By Bid' }
            : resolvedCategory === 'INDEX'
              ? { category: 'Index', sector: 'Equity Index', calculation: 'CFD', chartMode: 'By Bid' }
              : resolvedCategory === 'FOREX'
                ? {
                    category: MAJOR_FX_KEYS.has(key) ? 'Major' : 'Cross',
                    sector: 'Currency',
                    calculation: 'Forex',
                    chartMode: 'By Bid',
                  }
                : { category: 'Instrument', sector: '', calculation: 'CFD', chartMode: 'By Bid' };

  const base = {
    name: resolvedName && resolvedName !== key ? resolvedName : `${sym.replace(/m$/i, '')} Instrument`,
    category: 'Major',
    sector: 'Currency',
    spreadMode: 'Floating',
    stopsLevel: '0',
    calculation: 'Forex',
    chartMode: 'By Bid',
    sessions: DEFAULT_SESSIONS,
    ...inferredByCategory,
    ...explicit,
  };

  return {
    ...base,
    sessions: normalizeTradingSessions(base.sessions),
  };
}

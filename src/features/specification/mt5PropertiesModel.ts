// =============================================================================
// FILE: src/features/specification/mt5PropertiesModel.ts
//
// Pure view-model builder for the MT5-style Symbol Properties screen.
// Produces the exact 6 MT5 sections and exact row ordering observed in MT5:
//   1. PROPERTIES (24 rows from Exchange through Swap short)
//   2. SWAP RATES (weekday rollover multipliers)
//   3. COMMISSIONS (schedule banner + volume tier rows)
//   4. MARGIN RATE: INITIAL / MAINTENANCE (per-lot toggle + Type + order rows)
//   5. QUOTES SESSIONS (Sunday..Saturday)
//   6. TRADES SESSIONS (Sunday..Saturday)
//
// Strict backend-only contract:
//   Any field not supplied by the backend is represented strictly as '' (blank)
//   — never hardcoded, guessed from symbol names, or replaced with '—' / 'N/A'.
//
// Zero React Native imports so every rule is deterministically unit-testable
// under pure Node (`node:test`).
// =============================================================================

import {
  formatSpecNumber,
  formatSpecSpread,
  type SymbolSpecificationMarginRate,
  type SymbolSpecificationSnapshot,
  WEEKDAYS,
  type WeekdayKey,
} from './symbolSpecificationModel';

export type Mt5PropertyRow = Readonly<{
  key: string;
  label: string;
  value: string;
  multiline?: boolean;
}>;

export type Mt5CommissionGroup = Readonly<{
  key: string;
  banner: string | null;
  rows: readonly Readonly<{ key: string; left: string; right: string }>[];
}>;

export type Mt5MarginRateRow = Readonly<{
  key: string;
  label: string;
  range: string | null;
  rawDisplay: string;
  perLotDisplay: string;
}>;

export type Mt5PropertiesModel = Readonly<{
  propertyRows: readonly Mt5PropertyRow[];
  swapRateRows: readonly Mt5PropertyRow[];
  commissionGroups: readonly Mt5CommissionGroup[];
  marginRates: Readonly<{
    perLotCurrency: string | null;
    defaultShowPerLot: boolean;
    typeValue: string;
    rows: readonly Mt5MarginRateRow[];
  }>;
  quotesSessionRows: readonly Mt5PropertyRow[];
  tradesSessionRows: readonly Mt5PropertyRow[];
}>;

const formatMt5Spread = (snapshot: SymbolSpecificationSnapshot): string => {
  const raw = formatSpecSpread(snapshot);
  if (!raw) return '';
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'floating') return 'Floating';
  if (lowered === 'fixed') return 'Fixed';
  return raw.trim();
};

const formatMt5Execution = (executionMode: string | null): string => {
  if (!executionMode) return '';
  const trimmed = executionMode.trim();
  if (!trimmed) return '';
  const lowered = trimmed.toLowerCase();
  if (lowered === 'market' || lowered === 'market execution') return 'Market Execution';
  if (lowered === 'instant' || lowered === 'instant execution') return 'Instant Execution';
  if (lowered === 'request' || lowered === 'request execution') return 'Request Execution';
  if (lowered === 'exchange' || lowered === 'exchange execution') return 'Exchange Execution';
  return trimmed;
};

const formatMt5ContractSize = (snapshot: SymbolSpecificationSnapshot): string => {
  if (snapshot.contractSizeDisplay) return snapshot.contractSizeDisplay.trim();
  return formatSpecNumber(snapshot.contractSize) ?? '';
};

const formatMt5MarginBasis = (basis: string | null): string => {
  if (!basis) return '';
  const cleaned = basis
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
};

const normalizeMt5MarginOrderLabel = (rawLabel: string): string => {
  const normalized = rawLabel
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (normalized === 'buy' || normalized === 'market buy') return 'Market buy';
  if (normalized === 'sell' || normalized === 'market sell') return 'Market sell';
  if (normalized === 'buy limit') return 'Buy limit';
  if (normalized === 'sell limit') return 'Sell limit';
  if (normalized === 'buy stop') return 'Buy stop';
  if (normalized === 'sell stop') return 'Sell stop';
  if (normalized === 'buy stop limit') return 'Buy stop limit';
  if (normalized === 'sell stop limit') return 'Sell stop limit';
  if (!normalized) return '';
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
};

const isPrimaryMarketMarginLabel = (label: string): boolean =>
  label === 'Market buy' || label === 'Market sell';

const formatFixed7 = (value: number | null): string | null => {
  if (value === null || !Number.isFinite(value)) return null;
  return value.toFixed(7);
};

const formatPerLotCell = (value: number | null, approximate: boolean): string | null => {
  if (value === null || !Number.isFinite(value)) return null;
  return `${approximate ? '~' : ''}${value.toFixed(2)}`;
};

const formatPairSlash = (left: string | null, right: string | null): string => {
  if (left !== null && right !== null) return `${left} / ${right}`;
  if (left !== null) return left;
  if (right !== null) return right;
  return '';
};

const hasAnyPositiveMarginValue = (rate: SymbolSpecificationMarginRate): boolean =>
  (rate.initial !== null && rate.initial > 0) ||
  (rate.maintenance !== null && rate.maintenance > 0) ||
  (rate.initialPerLot !== null && rate.initialPerLot > 0) ||
  (rate.maintenancePerLot !== null && rate.maintenancePerLot > 0);

/**
 * Transforms a normalized backend `SymbolSpecificationSnapshot` into the exact
 * MT5 Properties screen structure. Every field absent from the backend becomes `''`.
 */
export function buildMt5PropertiesModel(
  snapshot: SymbolSpecificationSnapshot,
): Mt5PropertiesModel {
  const isTradeDisabled = snapshot.tradeMode?.trim().toLowerCase() === 'disabled';

  // 1. PROPERTIES (exact MT5 order; blank '' whenever omitted by backend)
  const propertyRows: Mt5PropertyRow[] = [
    { key: 'exchange', label: 'Exchange', value: snapshot.exchange ?? '' },
    { key: 'sector', label: 'Sector', value: snapshot.sector ?? '' },
    { key: 'industry', label: 'Industry', value: snapshot.industry ?? '' },
    { key: 'digits', label: 'Digits', value: formatSpecNumber(snapshot.digits, 0) ?? '' },
    { key: 'contractSize', label: 'Contract size', value: formatMt5ContractSize(snapshot) },
    { key: 'spread', label: 'Spread', value: formatMt5Spread(snapshot) },
    { key: 'stopLevels', label: 'Stop levels', value: formatSpecNumber(snapshot.stopsLevel, 0) ?? '' },
    { key: 'marginCurrency', label: 'Margin currency', value: snapshot.marginCurrency ?? '' },
    { key: 'profitCurrency', label: 'Profit currency', value: snapshot.profitCurrency ?? '' },
    { key: 'calculation', label: 'Calculation', value: snapshot.calculationMode ?? '' },
    { key: 'trade', label: 'Trade', value: snapshot.tradeMode ?? '' },
    { key: 'chartMode', label: 'Chart mode', value: snapshot.chartMode ?? '' },
    {
      key: 'execution',
      label: 'Execution',
      value: isTradeDisabled ? '' : formatMt5Execution(snapshot.executionMode),
    },
    {
      key: 'gtcMode',
      label: 'GTC mode',
      value: isTradeDisabled ? '' : (snapshot.gtcMode ?? ''),
    },
    {
      key: 'fillPolicy',
      label: 'Fill policy',
      value: isTradeDisabled ? '' : (snapshot.fillingMode ?? ''),
      multiline: true,
    },
    {
      key: 'expiration',
      label: 'Expiration',
      value: isTradeDisabled ? '' : (snapshot.expirationMode ?? ''),
      multiline: true,
    },
    {
      key: 'orders',
      label: 'Orders',
      value: isTradeDisabled ? '' : (snapshot.orderMode ?? ''),
      multiline: true,
    },
    {
      key: 'minVolume',
      label: 'Minimal volume',
      value: isTradeDisabled ? '' : (formatSpecNumber(snapshot.minVolume) ?? ''),
    },
    {
      key: 'maxVolume',
      label: 'Maximal volume',
      value: isTradeDisabled ? '' : (formatSpecNumber(snapshot.maxVolume) ?? ''),
    },
    {
      key: 'volumeStep',
      label: 'Volume step',
      value: isTradeDisabled ? '' : (formatSpecNumber(snapshot.volumeStep) ?? ''),
    },
    {
      key: 'volumeLimit',
      label: 'Volume limit',
      value: isTradeDisabled ? '' : (formatSpecNumber(snapshot.volumeLimit) ?? ''),
    },
    { key: 'swapType', label: 'Swap type', value: snapshot.swapMode ?? '' },
    { key: 'swapLong', label: 'Swap long', value: formatSpecNumber(snapshot.swapLong) ?? '' },
    { key: 'swapShort', label: 'Swap short', value: formatSpecNumber(snapshot.swapShort) ?? '' },
  ];

  // 2. SWAP RATES (Monday..Friday by default like MT5; includes weekend days if returned by backend)
  const hasWeekendSwapRates =
    snapshot.swapRates.sunday !== undefined || snapshot.swapRates.saturday !== undefined;
  const swapWeekdays = WEEKDAYS.filter(
    day => hasWeekendSwapRates || (day.key !== 'sunday' && day.key !== 'saturday'),
  );
  const swapRateRows: Mt5PropertyRow[] = swapWeekdays.map(day => {
    const raw = snapshot.swapRates[day.key];
    const value =
      typeof raw === 'number'
        ? (formatSpecNumber(raw) ?? '')
        : typeof raw === 'string'
          ? raw.trim()
          : '';
    return {
      key: `swap-${day.key}`,
      label: day.label,
      value,
    };
  });

  // 3. COMMISSIONS (backend schedules -> flat commission -> single blank row)
  const commissionGroups: Mt5CommissionGroup[] =
    snapshot.commissionSchedules.length > 0
      ? snapshot.commissionSchedules.map((schedule, sIdx) => ({
          key: `comm-sched-${sIdx}`,
          banner:
            schedule.description ??
            (schedule.title && schedule.title.trim().toLowerCase() !== 'commission'
              ? schedule.title
              : null),
          rows: schedule.tiers.map((tier, tIdx) => ({
            key: `comm-tier-${sIdx}-${tIdx}`,
            left: tier.range ?? tier.label ?? '',
            right: tier.value ?? '',
          })),
        }))
      : snapshot.commission !== null
        ? [
            {
              key: 'comm-flat',
              banner: null,
              rows: [
                {
                  key: 'comm-flat-row',
                  left: 'Commission',
                  right: formatSpecNumber(snapshot.commission) ?? '',
                },
              ],
            },
          ]
        : [
            {
              key: 'comm-empty',
              banner: null,
              rows: [{ key: 'comm-empty-row', left: 'Commission', right: '' }],
            },
          ];

  // 4. MARGIN RATE: INITIAL / MAINTENANCE
  const perLotCurrency =
    (snapshot.marginRatesCurrency ?? snapshot.depositCurrency)?.trim().toUpperCase() || null;

  const filteredRates = snapshot.marginRates.filter(rate => {
    const normalizedLabel = normalizeMt5MarginOrderLabel(rate.label);
    return isPrimaryMarketMarginLabel(normalizedLabel) || hasAnyPositiveMarginValue(rate);
  });

  const hasPerLotValues = filteredRates.some(
    rate => rate.initialPerLot !== null || rate.maintenancePerLot !== null,
  );

  const marginRows: Mt5MarginRateRow[] =
    filteredRates.length > 0
      ? filteredRates.map((rate, index) => {
          const label = normalizeMt5MarginOrderLabel(rate.label);
          return {
            key: `margin-${label}-${rate.range ?? 'all'}-${index}`,
            label,
            range: rate.range,
            rawDisplay: formatPairSlash(formatFixed7(rate.initial), formatFixed7(rate.maintenance)),
            perLotDisplay: formatPairSlash(
              formatPerLotCell(rate.initialPerLot, rate.initialPerLotApproximate),
              formatPerLotCell(rate.maintenancePerLot, rate.maintenancePerLotApproximate),
            ),
          };
        })
      : [
          { key: 'margin-market-buy', label: 'Market buy', range: null, rawDisplay: '', perLotDisplay: '' },
          { key: 'margin-market-sell', label: 'Market sell', range: null, rawDisplay: '', perLotDisplay: '' },
        ];

  // 5. QUOTES SESSIONS & 6. TRADES SESSIONS (Sunday..Saturday; blank '' when closed/omitted)
  const sessionsByDay = new Map<WeekdayKey, { quotes: string[]; trade: string[] }>();
  snapshot.sessions.forEach(s => {
    sessionsByDay.set(s.day, { quotes: s.quotes, trade: s.trade });
  });

  const quotesSessionRows: Mt5PropertyRow[] = WEEKDAYS.map(day => {
    const quotes = sessionsByDay.get(day.key)?.quotes ?? [];
    return {
      key: `quotes-session-${day.key}`,
      label: day.label,
      value: quotes.join('\n'),
      multiline: quotes.length > 1,
    };
  });

  const tradesSessionRows: Mt5PropertyRow[] = WEEKDAYS.map(day => {
    const trade = sessionsByDay.get(day.key)?.trade ?? [];
    return {
      key: `trades-session-${day.key}`,
      label: day.label,
      value: trade.join('\n'),
      multiline: trade.length > 1,
    };
  });

  return {
    propertyRows,
    swapRateRows,
    commissionGroups,
    marginRates: {
      perLotCurrency,
      defaultShowPerLot: hasPerLotValues,
      typeValue: formatMt5MarginBasis(snapshot.marginRatesBasis),
      rows: marginRows,
    },
    quotesSessionRows,
    tradesSessionRows,
  };
}

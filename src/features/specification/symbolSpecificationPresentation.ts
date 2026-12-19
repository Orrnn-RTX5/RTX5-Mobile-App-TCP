// =============================================================================
// FILE: src/features/specification/symbolSpecificationPresentation.ts
//
// Pure presentation & view-model layer for the Symbol Properties / Contract
// Specification screen (`SymbolPropertiesScreen` and `SymbolSpecificationSurface`).
//
// Transforms a raw `SymbolSpecificationSnapshot` into cleanly grouped
// institutional sections, at-a-glance executive KPI cards, semantic trade-access
// badges, weekly swap rollover strips, responsive margin rate cards, today-aware
// trading sessions, and a formatted plain-text summary for native Share export.
//
// Zero React Native UI imports so every rule is deterministically unit-testable
// under pure Node (`node:test`).
// =============================================================================

import { resolveSymbolDescription } from '../../utils/symbolDescription';
import {
  buildSymbolSpecificationSnapshot,
  EMPTY_SPECIFICATION_SNAPSHOT,
  formatSpecContractSize,
  formatSpecDate,
  formatSpecGroupedNumber,
  formatSpecNumber,
  formatSpecSpread,
  type DisplayRow,
  type SymbolSpecificationCommissionSchedule,
  type SymbolSpecificationMarginRate,
  type SymbolSpecificationMarginSpread,
  type SymbolSpecificationSession,
  type SymbolSpecificationSnapshot,
  WEEKDAYS,
  type WeekdayKey,
} from './symbolSpecificationModel';

export type SemanticTone = 'default' | 'positive' | 'negative' | 'warning' | 'muted';

export type TradeAccessBadge = Readonly<{
  label: string;
  tone: SemanticTone;
}>;

export type ExecutiveKpiItem = Readonly<{
  id: 'contract' | 'volume' | 'spread' | 'swap';
  label: string;
  value: string;
  secondaryValue?: string;
  valueTone?: SemanticTone;
  secondaryTone?: SemanticTone;
  sublabel?: string;
  isDualSwap?: boolean;
}>;

export type SwapDayCell = Readonly<{
  key: WeekdayKey;
  shortLabel: string;
  fullLabel: string;
  displayValue: string;
  isTriple: boolean;
  isMissing: boolean;
}>;

export type FormattedMarginRateItem = Readonly<{
  key: string;
  label: string;
  range: string | null;
  initialRate: string | null;
  initialPerLot: string | null;
  maintenanceRate: string | null;
  maintenancePerLot: string | null;
}>;

export type FormattedSessionDay = Readonly<{
  day: WeekdayKey;
  label: string;
  shortLabel: string;
  quotesText: string;
  tradeText: string;
  hasQuotes: boolean;
  hasTrade: boolean;
  isClosedDay: boolean;
  isToday: boolean;
}>;

export type SpecificationSectionId =
  | 'contract'
  | 'execution'
  | 'volume'
  | 'swaps'
  | 'commissions'
  | 'margin'
  | 'sessions';

export type SpecificationSectionNavItem = Readonly<{
  id: SpecificationSectionId;
  label: string;
}>;

export type SpecificationPresentationModel = Readonly<{
  isTradeDisabled: boolean;
  tradeAccessBadge: TradeAccessBadge | null;
  pageUrl: string | null;
  displayDescription: string | null;
  kpis: readonly ExecutiveKpiItem[];
  contractRows: readonly DisplayRow[];
  classificationRows: readonly DisplayRow[];
  executionRows: readonly DisplayRow[];
  instrumentExtraRows: readonly DisplayRow[];
  volume: Readonly<{
    minVolume: string;
    stepVolume: string;
    maxVolume: string;
    volumeLimit: string | null;
  }>;
  swaps: Readonly<{
    swapMode: string;
    swapLong: string;
    swapLongTone: SemanticTone;
    swapShort: string;
    swapShortTone: SemanticTone;
    tripleSwapDay: string | null;
    days: readonly SwapDayCell[];
  }>;
  commissions: Readonly<{
    schedules: readonly SymbolSpecificationCommissionSchedule[];
    flatCommission: string | null;
    truncatedCount: number;
    hasContent: boolean;
  }>;
  margin: Readonly<{
    summaryRows: readonly DisplayRow[];
    rates: readonly FormattedMarginRateItem[];
    ratesTruncatedCount: number;
    ratesMeta: string | null;
    ratesAsOf: string | null;
    spreads: readonly SymbolSpecificationMarginSpread[];
    spreadsTruncatedCount: number;
    hasContent: boolean;
  }>;
  sessions: Readonly<{
    timeZone: string | null;
    hasAnySchedule: boolean;
    days: readonly FormattedSessionDay[];
  }>;
  navItems: readonly SpecificationSectionNavItem[];
}>;

const SHORT_DAY_LABELS: Readonly<Record<WeekdayKey, string>> = {
  sunday: 'Sun',
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
};

const JS_DAY_TO_WEEKDAY: readonly WeekdayKey[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

/** Validates that a broker info URL uses strictly http: or https:. */
export function safeSpecificationWebUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Capitalizes spread display labels like "floating" -> "Floating" and appends "pts" to plain point counts. */
export function formatDisplaySpread(snapshot: SymbolSpecificationSnapshot): string | null {
  const raw = formatSpecSpread(snapshot);
  if (!raw) return null;
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'floating') return 'Floating';
  if (lowered === 'fixed') return 'Fixed';
  if (/^\d+(?:\.\d+)?$/.test(raw.trim())) return `${raw.trim()} pts`;
  return raw;
}

/** Resolves semantic status badge for Trade Access (strictly from broker contract rules). */
export function resolveTradeAccessBadge(
  tradeMode: string | null,
  tradingEnabled: boolean | null,
): TradeAccessBadge | null {
  const normalized = tradeMode?.trim().toLowerCase() ?? '';
  if (normalized) {
    if (normalized.includes('disabled') || normalized === 'no') {
      return { label: tradeMode!.trim(), tone: 'negative' };
    }
    if (normalized.includes('close') || normalized.includes('long only') || normalized.includes('short only')) {
      return { label: tradeMode!.trim(), tone: 'warning' };
    }
    if (normalized.includes('full') || normalized.includes('enabled') || normalized.includes('open')) {
      return { label: tradeMode!.trim(), tone: 'positive' };
    }
    return { label: tradeMode!.trim(), tone: 'default' };
  }

  if (tradingEnabled === false) {
    return { label: 'Disabled', tone: 'negative' };
  }
  if (tradingEnabled === true) {
    return { label: 'Full access', tone: 'positive' };
  }

  return null;
}

const resolveSwapTone = (value: number | null): SemanticTone => {
  if (value === null || !Number.isFinite(value) || value === 0) return 'default';
  return value > 0 ? 'positive' : 'negative';
};

const formatSignedSwap = (value: number | null): string => {
  if (value === null || !Number.isFinite(value)) return '—';
  const formatted = formatSpecNumber(value);
  if (!formatted) return '—';
  return value > 0 && !formatted.startsWith('+') ? `+${formatted}` : formatted;
};

const formatMarginHeadingToken = (value: string): string =>
  value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, ch => ch.toUpperCase());

const formatCompactRate = (value: number | null): string | null => {
  if (value === null || !Number.isFinite(value)) return null;
  // Trim noisy trailing zeros past 4 decimals (e.g. 1.0000000 -> "1.00", 0.005 -> "0.005")
  return formatSpecGroupedNumber(value, 2, 6);
};

const formatPerLotAmount = (
  value: number | null,
  rowCurrency: string | null,
  headerCurrency: string | null,
  approximate: boolean,
): string | null => {
  if (value === null || !Number.isFinite(value)) return null;
  const formatted = formatSpecGroupedNumber(value, 2, 2);
  if (!formatted) return null;
  const currency = (rowCurrency ?? headerCurrency)?.toUpperCase() ?? null;
  return `${approximate ? '~' : ''}${formatted}${currency ? ` ${currency}` : ''}`;
};

const formatSessionRangeList = (ranges: readonly string[]): string =>
  ranges.map(r => r.replace(/\s*-\s*/g, ' – ')).join('\n');

const keepPopulatedRows = (rows: DisplayRow[]): DisplayRow[] =>
  rows.filter((row): row is DisplayRow & { value: string } => row.value !== null && row.value.trim() !== '');

interface PreformattedSpecScalars {
  contractSize: string | null;
  digitsDisplay: string | null;
  spreadDisplay: string | null;
  stopsLevelDisplay: string | null;
  minVol: string | null;
  maxVol: string | null;
  stepVol: string | null;
  swapLongFormatted: string;
  swapShortFormatted: string;
  swapLongTone: SemanticTone;
  swapShortTone: SemanticTone;
}

const buildPreformattedScalars = (
  snapshot: SymbolSpecificationSnapshot,
  isTradeDisabled: boolean,
): PreformattedSpecScalars => ({
  contractSize: formatSpecContractSize(snapshot),
  digitsDisplay: formatSpecNumber(snapshot.digits, 0),
  spreadDisplay: formatDisplaySpread(snapshot),
  stopsLevelDisplay:
    snapshot.stopsLevel !== null ? formatSpecNumber(snapshot.stopsLevel) : null,
  minVol: isTradeDisabled ? null : formatSpecNumber(snapshot.minVolume),
  maxVol: isTradeDisabled ? null : formatSpecNumber(snapshot.maxVolume),
  stepVol: isTradeDisabled ? null : formatSpecNumber(snapshot.volumeStep),
  swapLongFormatted: formatSignedSwap(snapshot.swapLong),
  swapShortFormatted: formatSignedSwap(snapshot.swapShort),
  swapLongTone: resolveSwapTone(snapshot.swapLong),
  swapShortTone: resolveSwapTone(snapshot.swapShort),
});

/**
 * Builds the 4 at-a-glance Executive KPI metrics shown at the top of Properties.
 */
export function buildExecutiveKpiMetrics(
  snapshot: SymbolSpecificationSnapshot,
  isTradeDisabled: boolean,
  preformatted?: PreformattedSpecScalars,
): readonly ExecutiveKpiItem[] {
  const scalars = preformatted ?? buildPreformattedScalars(snapshot, isTradeDisabled);
  const contractSize = scalars.contractSize ?? '—';
  const contractSublabel = snapshot.calculationMode ?? (snapshot.baseCurrency ? `Base ${snapshot.baseCurrency}` : '1.00 lot');

  const { minVol, maxVol, stepVol, spreadDisplay, digitsDisplay, stopsLevelDisplay } = scalars;
  const volumeValue = minVol && maxVol
    ? `${minVol} – ${maxVol}`
    : minVol
      ? `Min ${minVol}`
      : maxVol
        ? `Max ${maxVol}`
        : '—';
  const volumeSublabel = stepVol ? `Step ${stepVol} lots` : 'Lots';

  const spreadValue = spreadDisplay ?? (digitsDisplay ? `${digitsDisplay} Digits` : '—');
  const spreadSublabel = spreadDisplay
    ? (digitsDisplay ? `${digitsDisplay} Digits` : (stopsLevelDisplay ? `Stops ${stopsLevelDisplay}` : 'Spread'))
    : (stopsLevelDisplay ? `Stops ${stopsLevelDisplay}` : 'Precision');

  const hasSwaps = snapshot.swapLong !== null || snapshot.swapShort !== null;
  const swapOrExecutionKpi: ExecutiveKpiItem = hasSwaps
    ? {
        id: 'swap',
        label: 'Swap L / S',
        value: scalars.swapLongFormatted,
        secondaryValue: scalars.swapShortFormatted,
        valueTone: scalars.swapLongTone,
        secondaryTone: scalars.swapShortTone,
        sublabel: snapshot.swapMode ?? 'Overnight',
        isDualSwap: true,
      }
    : {
        id: 'swap',
        label: 'Execution',
        value: (isTradeDisabled ? null : snapshot.executionMode) ?? '—',
        sublabel: (isTradeDisabled ? null : snapshot.gtcMode) ?? snapshot.chartMode ?? 'Order routing',
      };

  return [
    {
      id: 'contract',
      label: 'Contract Size',
      value: contractSize,
      sublabel: contractSublabel,
    },
    {
      id: 'volume',
      label: 'Volume Range',
      value: volumeValue,
      sublabel: volumeSublabel,
    },
    {
      id: 'spread',
      label: spreadDisplay ? 'Spread' : 'Precision',
      value: spreadValue,
      sublabel: spreadSublabel,
    },
    swapOrExecutionKpi,
  ];
}

const presentationCacheBySnapshot = new WeakMap<
  SymbolSpecificationSnapshot,
  Map<string, SpecificationPresentationModel>
>();

const buildUncachedSpecificationPresentation = (
  symbol: string,
  snapshot: SymbolSpecificationSnapshot,
  todayKey: WeekdayKey,
): SpecificationPresentationModel => {
  const isTradeDisabled = snapshot.tradeMode?.trim().toLowerCase() === 'disabled';
  const tradeAccessBadge = resolveTradeAccessBadge(snapshot.tradeMode, snapshot.tradingEnabled);
  const pageUrl = safeSpecificationWebUrl(snapshot.pageUrl);
  const displayDescription = resolveSymbolDescription(symbol, snapshot.description) || null;

  const scalars = buildPreformattedScalars(snapshot, isTradeDisabled);
  const kpis = buildExecutiveKpiMetrics(snapshot, isTradeDisabled, scalars);

  // 1. Core Contract & Pricing rows (reusing preformatted KPI scalars to avoid duplicate Intl formatting).
  const contractRows: DisplayRow[] = keepPopulatedRows([
    { label: 'Contract size', value: scalars.contractSize ?? '—', kind: 'decimal' },
    { label: 'Digits', value: scalars.digitsDisplay ?? '—', kind: 'integer' },
    { label: 'Spread', value: scalars.spreadDisplay ?? '—', kind: 'integer' },
    {
      label: 'Stops level',
      value: scalars.stopsLevelDisplay !== null ? `${scalars.stopsLevelDisplay} pts` : '—',
      kind: 'integer',
    },
    {
      label: 'Freeze level',
      value: snapshot.freezeLevel !== null ? `${formatSpecNumber(snapshot.freezeLevel)} pts` : null,
      kind: 'integer',
    },
    { label: 'Tick size', value: formatSpecNumber(snapshot.tickSize), kind: 'decimal' },
    { label: 'Tick value', value: formatSpecNumber(snapshot.tickValue), kind: 'decimal' },
    { label: 'Calculation', value: snapshot.calculationMode ?? '—', kind: 'enum' },
    { label: 'Chart mode', value: snapshot.chartMode ?? '—', kind: 'enum' },
    { label: 'Margin currency', value: snapshot.marginCurrency ?? '—', kind: 'text' },
    { label: 'Profit currency', value: snapshot.profitCurrency ?? '—', kind: 'text' },
    {
      label: 'Base currency',
      value:
        snapshot.baseCurrency && snapshot.baseCurrency !== snapshot.marginCurrency
          ? snapshot.baseCurrency
          : null,
      kind: 'text',
    },
  ]);

  // Optional Reference / Classification metadata — shown only when the broker supplies real values (zero dash spam).
  const classificationRows: DisplayRow[] = keepPopulatedRows([
    { label: 'ISIN', value: snapshot.isin, kind: 'text' },
    { label: 'CFI', value: snapshot.cfi, kind: 'text' },
    { label: 'Exchange', value: snapshot.exchange, kind: 'text' },
    { label: 'Category', value: snapshot.category, kind: 'text' },
    { label: 'Sector', value: snapshot.sector, kind: 'enum' },
    { label: 'Industry', value: snapshot.industry, kind: 'enum' },
    { label: 'Country', value: snapshot.country, kind: 'text' },
    { label: 'Subscription', value: snapshot.subscription, kind: 'enum' },
    { label: 'Ticks history', value: snapshot.ticksHistory, kind: 'enum' },
    {
      label: 'Liquidity rate',
      value: formatSpecGroupedNumber(snapshot.liquidityRate, 3, 3),
      kind: 'decimal',
    },
  ]);

  // 2. Execution & Order Routing rows (masked to '—' when trade-disabled).
  const executionRows: DisplayRow[] = keepPopulatedRows([
    {
      label: 'Trade',
      value: snapshot.tradeMode ?? '—',
      kind: 'enum',
      ...(isTradeDisabled ? { tone: 'negative' as const } : {}),
    },
    { label: 'Execution', value: (isTradeDisabled ? null : snapshot.executionMode) ?? '—', kind: 'enum' },
    { label: 'GTC mode', value: (isTradeDisabled ? null : snapshot.gtcMode) ?? '—', kind: 'enum' },
    { label: 'Filling', value: (isTradeDisabled ? null : snapshot.fillingMode) ?? '—', kind: 'enum' },
    { label: 'Expiration', value: (isTradeDisabled ? null : snapshot.expirationMode) ?? '—', kind: 'enum' },
    { label: 'Orders', value: (isTradeDisabled ? null : snapshot.orderMode) ?? '—', kind: 'enum' },
  ]);

  // Optional Derivative / Bond / Futures lifecycle rows (hidden unless supplied by broker).
  const instrumentExtraRows: DisplayRow[] = keepPopulatedRows([
    { label: 'First trade', value: formatSpecDate(snapshot.startTime), kind: 'calendar' },
    { label: 'Last trade', value: formatSpecDate(snapshot.expirationTime), kind: 'calendar' },
    { label: 'Underlying', value: snapshot.underlying, kind: 'text' },
    { label: 'Option type', value: snapshot.optionRight, kind: 'enum' },
    { label: 'Option exercise', value: snapshot.optionMode, kind: 'enum' },
    { label: 'Strike price', value: formatSpecNumber(snapshot.optionStrike), kind: 'decimal' },
    { label: 'Face value', value: formatSpecNumber(snapshot.faceValue), kind: 'decimal' },
    { label: 'Accrued interest', value: formatSpecNumber(snapshot.accruedInterest), kind: 'decimal' },
  ]);

  // 3. Volume & Lot Limits (reuse preformatted KPI volume strings)
  const volume = {
    minVolume: scalars.minVol ?? '—',
    stepVolume: scalars.stepVol ?? '—',
    maxVolume: scalars.maxVol ?? '—',
    volumeLimit: isTradeDisabled ? null : formatSpecNumber(snapshot.volumeLimit),
  };

  // 4. Overnight Swaps & Weekly Rollover Schedule
  const hasWeekendSwapRates =
    snapshot.swapRates.sunday !== undefined || snapshot.swapRates.saturday !== undefined;
  const activeSwapWeekdays = WEEKDAYS.filter(
    day => hasWeekendSwapRates || (day.key !== 'sunday' && day.key !== 'saturday'),
  );

  let detectedTripleDay: string | null = snapshot.swapRolloverDay;
  const swapDays: SwapDayCell[] = activeSwapWeekdays.map(day => {
    const raw = snapshot.swapRates[day.key];
    const numeric = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
    const isTriple = Number.isFinite(numeric) && numeric >= 3;
    if (isTriple && !detectedTripleDay) {
      detectedTripleDay = day.label;
    }

    const displayValue =
      typeof raw === 'number'
        ? `${formatSpecNumber(raw)}×`
        : typeof raw === 'string' && raw.trim()
          ? raw.trim()
          : '—';

    return {
      key: day.key,
      shortLabel: SHORT_DAY_LABELS[day.key],
      fullLabel: day.label,
      displayValue,
      isTriple,
      isMissing: raw === undefined,
    };
  });

  const swaps = {
    swapMode: snapshot.swapMode ?? '—',
    swapLong: scalars.swapLongFormatted,
    swapLongTone: scalars.swapLongTone,
    swapShort: scalars.swapShortFormatted,
    swapShortTone: scalars.swapShortTone,
    tripleSwapDay: detectedTripleDay,
    days: swapDays,
  };

  // 5. Commissions
  const flatCommission =
    snapshot.commissionSchedules.length === 0 && snapshot.commission !== null
      ? formatSpecGroupedNumber(snapshot.commission, 2, 4)
      : null;
  const commissions = {
    schedules: snapshot.commissionSchedules,
    flatCommission,
    truncatedCount: snapshot.commissionSchedulesTruncatedCount ?? 0,
    hasContent: snapshot.commissionSchedules.length > 0 || flatCommission !== null,
  };

  // 6. Margin & Collateral
  const hedgedMarginDisplay =
    snapshot.marginHedgedUseLeg === true
      ? 'Larger leg'
      : formatSpecGroupedNumber(snapshot.marginHedged, 0, 4);

  const marginSummaryRows: DisplayRow[] = keepPopulatedRows([
    { label: 'Initial margin', value: formatSpecGroupedNumber(snapshot.marginInitial, 0, 4), kind: 'decimal' },
    { label: 'Maintenance margin', value: formatSpecGroupedNumber(snapshot.marginMaintenance, 0, 4), kind: 'decimal' },
    { label: 'Hedged margin', value: hedgedMarginDisplay ?? '—', kind: 'decimal' },
    { label: 'Margin rate', value: formatSpecNumber(snapshot.marginRate), kind: 'decimal' },
  ]);

  const formattedMarginRates: FormattedMarginRateItem[] = snapshot.marginRates.map(
    (rate: SymbolSpecificationMarginRate, index: number) => ({
      key: `${rate.label}:${rate.range ?? 'all'}:${index}`,
      label: rate.label,
      range: rate.range,
      initialRate: formatCompactRate(rate.initial),
      initialPerLot: formatPerLotAmount(
        rate.initialPerLot,
        rate.currency,
        snapshot.marginRatesCurrency,
        rate.initialPerLotApproximate,
      ),
      maintenanceRate: formatCompactRate(rate.maintenance),
      maintenancePerLot: formatPerLotAmount(
        rate.maintenancePerLot,
        rate.currency,
        snapshot.marginRatesCurrency,
        rate.maintenancePerLotApproximate,
      ),
    }),
  );

  const marginMetaParts = [snapshot.marginRatesMode, snapshot.marginRatesBasis]
    .filter((v): v is string => Boolean(v))
    .map(formatMarginHeadingToken);
  if (snapshot.marginRatesCurrency) {
    marginMetaParts.push(snapshot.marginRatesCurrency.toUpperCase());
  }

  const margin = {
    summaryRows: marginSummaryRows,
    rates: formattedMarginRates,
    ratesTruncatedCount: snapshot.marginRatesTruncatedCount ?? 0,
    ratesMeta: marginMetaParts.length > 0 ? marginMetaParts.join(' · ') : null,
    ratesAsOf: formatSpecDate(snapshot.marginRatesAsOf),
    spreads: snapshot.marginSpreads,
    spreadsTruncatedCount: snapshot.marginSpreadsTruncatedCount ?? 0,
    hasContent:
      marginSummaryRows.length > 0 ||
      formattedMarginRates.length > 0 ||
      snapshot.marginSpreads.length > 0,
  };

  // 7. Trading Sessions (7-day schedule with Today highlight)
  const hasAnySchedule = snapshot.sessions.some(
    (s: SymbolSpecificationSession) => s.quotes.length > 0 || s.trade.length > 0,
  );

  const sessionDays: FormattedSessionDay[] = snapshot.sessions.map(session => {
    const hasQuotes = session.quotes.length > 0;
    const hasTrade = session.trade.length > 0;
    const isClosedDay = hasAnySchedule && !hasQuotes && !hasTrade;

    return {
      day: session.day,
      label: session.label,
      shortLabel: SHORT_DAY_LABELS[session.day],
      quotesText: hasQuotes ? formatSessionRangeList(session.quotes) : hasAnySchedule ? 'Closed' : '—',
      tradeText: hasTrade ? formatSessionRangeList(session.trade) : hasAnySchedule ? 'Closed' : '—',
      hasQuotes,
      hasTrade,
      isClosedDay,
      isToday: session.day === todayKey,
    };
  });

  const sessions = {
    timeZone: snapshot.sessionTimeZone,
    hasAnySchedule,
    days: sessionDays,
  };

  // Quick-jump section navigation bar items (only include sections that render content).
  const navItems: SpecificationSectionNavItem[] = [
    { id: 'contract', label: 'Contract' },
    { id: 'execution', label: 'Execution' },
    { id: 'volume', label: 'Volume' },
    { id: 'swaps', label: 'Swaps' },
    ...(commissions.hasContent ? [{ id: 'commissions' as const, label: 'Commissions' }] : []),
    ...(margin.hasContent ? [{ id: 'margin' as const, label: 'Margin' }] : []),
    { id: 'sessions', label: 'Sessions' },
  ];

  return {
    isTradeDisabled,
    tradeAccessBadge,
    pageUrl,
    displayDescription,
    kpis,
    contractRows,
    classificationRows,
    executionRows,
    instrumentExtraRows,
    volume,
    swaps,
    commissions,
    margin,
    sessions,
    navItems,
  };
};

/**
 * Builds the complete structured presentation model for `SymbolSpecificationSurface`
 * and `SymbolPropertiesScreen`. WeakMap-cached per `(snapshot, symbol, weekday)` so
 * prefetched & repeated opens skip recomputation.
 */
export function buildSpecificationPresentation(
  symbol: string,
  snapshot: SymbolSpecificationSnapshot,
  nowDate: Date = new Date(),
): SpecificationPresentationModel {
  const todayKey = JS_DAY_TO_WEEKDAY[nowDate.getDay()] ?? 'monday';
  const cacheKey = `${symbol}\u0000${todayKey}`;
  let byKey = presentationCacheBySnapshot.get(snapshot);
  const cached = byKey?.get(cacheKey);
  if (cached) return cached;

  const built = buildUncachedSpecificationPresentation(symbol, snapshot, todayKey);
  if (!byKey) {
    byKey = new Map();
    presentationCacheBySnapshot.set(snapshot, byKey);
  } else if (byKey.size >= 8) {
    const oldest = byKey.keys().next().value;
    if (oldest !== undefined) byKey.delete(oldest);
  }
  byKey.set(cacheKey, built);
  return built;
}

/** Shared empty presentation model used while the loading skeleton is displayed. */
export const EMPTY_SPECIFICATION_PRESENTATION: SpecificationPresentationModel =
  buildSpecificationPresentation('', EMPTY_SPECIFICATION_SNAPSHOT);

/**
 * Pre-populates both snapshot and presentation WeakMap caches during background
 * prefetch so opening the Properties/Specification screen renders with zero recompute.
 */
export function warmSymbolSpecificationCaches(
  symbol: string,
  instrument: Readonly<Record<string, unknown>>,
): void {
  const snapshot = buildSymbolSpecificationSnapshot(instrument);
  buildSpecificationPresentation(symbol, snapshot);
}

/**
 * Formats an institutional plain-text Contract Specification sheet suitable
 * for native iOS/Android Share export.
 */
export function formatSpecificationShareText(
  symbol: string,
  instrumentName: string,
  descriptor: string,
  snapshot: SymbolSpecificationSnapshot,
): string {
  const model = buildSpecificationPresentation(symbol, snapshot);
  const lines: string[] = [
    `${symbol} — ${instrumentName}`,
    ...(descriptor ? [descriptor] : []),
    '',
    'Contract Overview',
    ...model.contractRows
      .filter(r => r.value && r.value !== '—')
      .map(r => `• ${r.label}: ${r.value}`),
    '',
    'Volume & Execution',
    ...(model.volume.minVolume !== '—' || model.volume.maxVolume !== '—'
      ? [`• Volume: ${model.volume.minVolume} – ${model.volume.maxVolume} (step ${model.volume.stepVolume})`]
      : []),
    ...model.executionRows
      .filter(r => r.value && r.value !== '—')
      .map(r => `• ${r.label}: ${r.value}`),
  ];

  if (model.swaps.swapLong !== '—' || model.swaps.swapShort !== '—') {
    lines.push(
      '',
      'Overnight Swaps',
      `• Swap long: ${model.swaps.swapLong}`,
      `• Swap short: ${model.swaps.swapShort}`,
      ...(model.swaps.swapMode !== '—' ? [`• Swap type: ${model.swaps.swapMode}`] : []),
      ...(model.swaps.tripleSwapDay ? [`• Triple swap: ${model.swaps.tripleSwapDay}`] : []),
    );
  }

  if (model.sessions.hasAnySchedule) {
    lines.push(
      '',
      `Trading Sessions${model.sessions.timeZone ? ` (${model.sessions.timeZone})` : ''}`,
      ...model.sessions.days.map(d =>
        d.isClosedDay
          ? `• ${d.shortLabel}: Closed`
          : `• ${d.shortLabel}: ${d.tradeText.replace(/\n/g, ', ')}`,
      ),
    );
  }

  return lines.join('\n').trim();
}

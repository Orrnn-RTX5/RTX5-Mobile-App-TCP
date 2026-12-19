// =============================================================================
// FILE: src/features/specification/symbolSpecificationModel.ts
//
// WHAT THIS FILE DOES (in simple words):
// Pure data-normalization and formatting layer for the Symbol Specification
// screen. Different broker servers send instrument contract details using
// slightly different field names and formats; this file parses any supported
// raw broker payload into one clean `SymbolSpecificationSnapshot` object plus
// formatted display helpers (`formatSpecNumber`, `formatSpecSpread`,
// `formatSpecContractSize`, `formatSpecDate`, `titleCase`).
//
// MAIN PARTS:
// - TypeScript interfaces for weekly sessions, margin rates, commission tiers,
//   spreads, and the full normalized `SymbolSpecificationSnapshot`.
// - `buildSymbolSpecificationSnapshot`: merges the live specification response
//   with cached catalog fallback metadata without inventing missing broker values.
// - Display formatters used by `SymbolSpecificationModal.tsx`.
// =============================================================================

import { normalizeSymbolDescriptionText } from '../../utils/symbolDescription';

// Canonical Sunday-to-Saturday day list with short aliases so we can match
// whichever weekday format (number 0-6, "mon", "Monday") a broker server sends.
export const WEEKDAYS = [
  { key: 'sunday', label: 'Sunday', aliases: ['sun'] },
  { key: 'monday', label: 'Monday', aliases: ['mon'] },
  { key: 'tuesday', label: 'Tuesday', aliases: ['tue', 'tues'] },
  { key: 'wednesday', label: 'Wednesday', aliases: ['wed'] },
  { key: 'thursday', label: 'Thursday', aliases: ['thu', 'thur', 'thurs'] },
  { key: 'friday', label: 'Friday', aliases: ['fri'] },
  { key: 'saturday', label: 'Saturday', aliases: ['sat'] },
] as const;

export type WeekdayKey = (typeof WEEKDAYS)[number]['key'];

// Daily market hours for one weekday: when price quotes stream vs. when orders execute.
export interface SymbolSpecificationSession {
  day: WeekdayKey;
  label: string;
  quotes: string[];
  trade: string[];
}

// One row in the Margin Rates table (initial = collateral to open,
// maintenance = collateral to keep a trade open, both raw rate and per-lot cost).
export interface SymbolSpecificationMarginRate {
  label: string;
  range: string | null;
  initial: number | null;
  maintenance: number | null;
  initialPerLot: number | null;
  maintenancePerLot: number | null;
  initialPerLotApproximate: boolean;
  maintenancePerLotApproximate: boolean;
  currency: string | null;
}

// One fee tier inside a broker's commission schedule (for example per lot or by volume range).
export interface SymbolSpecificationCommissionTier {
  label: string | null;
  range: string | null;
  value: string;
}

// A named group of commission tiers (for example "Standard Commission | per deal").
export interface SymbolSpecificationCommissionSchedule {
  title: string;
  description: string | null;
  tiers: SymbolSpecificationCommissionTier[];
}

// A reduced-margin spread pair combining two opposite legs (Leg A and Leg B).
export interface SymbolSpecificationMarginSpread {
  name: string;
  legA: string;
  legB: string;
  margin: string | null;
}

// Internal bundle returned by the margin-rate parser before being flattened into the snapshot.
interface SymbolSpecificationMarginRateSection {
  rates: SymbolSpecificationMarginRate[];
  truncatedCount: number;
  mode: string | null;
  basis: string | null;
  currency: string | null;
  asOf: number | string | null;
}

// Complete normalized contract specification for one trading symbol.
// Every field is nullable so missing broker values stay cleanly unknown instead of guessed.
export interface SymbolSpecificationSnapshot {
  description: string | null;
  pageUrl: string | null;
  isin: string | null;
  category: string | null;
  exchange: string | null;
  cfi: string | null;
  sector: string | null;
  industry: string | null;
  country: string | null;
  digits: number | null;
  spread: number | null;
  fixedSpreadPoints: number | null;
  spreadFloating: boolean | null;
  spreadMode: string | null;
  contractSize: number | null;
  contractSizeUnit: string | null;
  contractSizeDisplay: string | null;
  stopsLevel: number | null;
  freezeLevel: number | null;
  tickSize: number | null;
  tickValue: number | null;
  tickValueProfit: number | null;
  tickValueLoss: number | null;
  minVolume: number | null;
  maxVolume: number | null;
  volumeStep: number | null;
  volumeLimit: number | null;
  marginRate: number | null;
  marginInitial: number | null;
  marginMaintenance: number | null;
  marginHedged: number | null;
  marginHedgedUseLeg: boolean | null;
  swapLong: number | null;
  swapShort: number | null;
  swapMode: string | null;
  swapRolloverDay: string | null;
  swapRates: Partial<Record<WeekdayKey, number | string>>;
  commission: number | null;
  tradingEnabled: boolean | null;
  chartMode: string | null;
  tradeMode: string | null;
  calculationMode: string | null;
  executionMode: string | null;
  gtcMode: string | null;
  fillingMode: string | null;
  expirationMode: string | null;
  orderMode: string | null;
  baseCurrency: string | null;
  profitCurrency: string | null;
  marginCurrency: string | null;
  depositCurrency: string | null;
  subscription: string | null;
  ticksHistory: string | null;
  liquidityRate: number | null;
  sessions: SymbolSpecificationSession[];
  sessionTimeZone: string | null;
  marginRates: SymbolSpecificationMarginRate[];
  marginRatesMode: string | null;
  marginRatesBasis: string | null;
  marginRatesCurrency: string | null;
  marginRatesAsOf: number | string | null;
  startTime: number | string | null;
  expirationTime: number | string | null;
  faceValue: number | null;
  accruedInterest: number | null;
  optionMode: string | null;
  optionRight: string | null;
  underlying: string | null;
  optionStrike: number | null;
  commissionSchedules: SymbolSpecificationCommissionSchedule[];
  marginSpreads: SymbolSpecificationMarginSpread[];
  marginRatesTruncatedCount?: number;
  commissionSchedulesTruncatedCount?: number;
  marginSpreadsTruncatedCount?: number;
}

// One formatted label/value row rendered in the specification table UI.
export interface DisplayRow {
  label: string;
  value: string | null;
  tone?: 'default' | 'positive' | 'negative';
  kind?: 'text' | 'integer' | 'decimal' | 'enum' | 'calendar';
}

// Wrapper property names where different broker backends may nest contract details.
const NESTED_SPECIFICATION_KEYS = [
  'brokerSpecification',
  'instrument',
  'specification',
  'spec',
  'contract',
  'trading_conditions',
  'tradingConditions',
  'volume',
  'costs',
  'metadata',
  'details',
] as const;

// Safely narrows an unknown value to a plain key-value object (excluding arrays and null).
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const MAX_SPEC_SECTION_ITEMS = 100;
const NORMALIZED_KEY_CACHE_MAX = 512;
const TITLE_CASE_CACHE_MAX = 256;

const normalizedSpecKeyCache = new Map<string, string>();
const normalizedAliasKeyCache = new Map<string, string>();
const titleCaseCache = new Map<string, string>();

// Strips "symbol_" prefixes, punctuation, and case so "SYMBOL_SWAP_LONG" and
// "swapLong" compare equal during loose field lookup.
const normalizeSpecificationKey = (value: string): string => {
  const cached = normalizedSpecKeyCache.get(value);
  if (cached !== undefined) return cached;
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^symbol[_-]?/, '')
    .replace(/[^a-z0-9]/g, '');
  if (normalizedSpecKeyCache.size >= NORMALIZED_KEY_CACHE_MAX) {
    const oldest = normalizedSpecKeyCache.keys().next().value;
    if (oldest !== undefined) normalizedSpecKeyCache.delete(oldest);
  }
  normalizedSpecKeyCache.set(value, normalized);
  return normalized;
};

const normalizeAliasKey = (value: string): string => {
  const cached = normalizedAliasKeyCache.get(value);
  if (cached !== undefined) return cached;
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalizedAliasKeyCache.size >= NORMALIZED_KEY_CACHE_MAX) {
    const oldest = normalizedAliasKeyCache.keys().next().value;
    if (oldest !== undefined) normalizedAliasKeyCache.delete(oldest);
  }
  normalizedAliasKeyCache.set(value, normalized);
  return normalized;
};

interface IndexedSpecificationRecord {
  raw: Record<string, unknown>;
  normalized: Map<string, unknown>;
}

const buildIndexedSpecificationRecord = (
  record: Record<string, unknown>,
): IndexedSpecificationRecord => {
  const normalized = new Map<string, unknown>();
  for (const key in record) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const value = record[key];
    if (value === undefined || value === null || value === '') continue;
    const normKey = normalizeSpecificationKey(key);
    if (!normalized.has(normKey)) {
      normalized.set(normKey, value);
    }
  }
  return { raw: record, normalized };
};

// Walks up to 3 levels into known wrapper sub-objects (like `contract` or
// `tradingConditions`), collecting deeper child objects first so more specific
// broker fields take precedence over outer summary fields.
const collectSpecificationRecords = (value: unknown): IndexedSpecificationRecord[] => {
  const root = asRecord(value);
  if (!root) return [];

  const records: IndexedSpecificationRecord[] = [];
  const seen = new Set<Record<string, unknown>>([root]);
  const visit = (record: Record<string, unknown>, depth: number) => {
    if (depth < 3) {
      for (let i = 0; i < NESTED_SPECIFICATION_KEYS.length; i += 1) {
        const nested = asRecord(record[NESTED_SPECIFICATION_KEYS[i]]);
        if (!nested || seen.has(nested)) continue;
        seen.add(nested);
        visit(nested, depth + 1);
      }
    }

    records.push(buildIndexedSpecificationRecord(record));
  };

  visit(root, 0);

  return records;
};

// Searches collected specification records for the first non-empty field
// matching any candidate key (trying exact key matches first, then pre-indexed normalized matches).
const readRaw = (
  records: readonly IndexedSpecificationRecord[],
  keys: readonly string[],
): unknown => {
  for (let i = 0; i < records.length; i += 1) {
    const { raw, normalized } = records[i];
    for (let k = 0; k < keys.length; k += 1) {
      const value = raw[keys[k]];
      if (value !== undefined && value !== null && value !== '') return value;
    }

    for (let k = 0; k < keys.length; k += 1) {
      const value = normalized.get(normalizeSpecificationKey(keys[k]));
      if (value !== undefined && value !== null && value !== '') return value;
    }
  }

  return undefined;
};

// Reads a trimmed non-empty text field from the specification records.
const readString = (
  records: readonly IndexedSpecificationRecord[],
  keys: readonly string[],
): string | null => {
  const value = readRaw(records, keys);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();

  return trimmed || null;
};

// Reads a finite numeric field (accepting both numbers and numeric strings).
const readNumber = (
  records: readonly IndexedSpecificationRecord[],
  keys: readonly string[],
): number | null => {
  const value = readRaw(records, keys);
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = typeof value === 'number' ? value : Number(value.trim());

  return Number.isFinite(parsed) ? parsed : null;
};

// Converts common broker boolean encodings (true/false, 1/0, "enabled"/"disabled",
// "floating"/"fixed") into a strict boolean, or null if unrecognized.
const parseBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['true', 'yes', 'enabled', 'active', 'open', 'floating', '1'].includes(normalized)) return true;
  if (['false', 'no', 'disabled', 'inactive', 'closed', 'fixed', '0'].includes(normalized)) return false;

  return null;
};

// Reads a boolean flag from the specification records using any of the candidate keys.
const readBoolean = (
  records: readonly IndexedSpecificationRecord[],
  keys: readonly string[],
): boolean | null => parseBoolean(readRaw(records, keys));

// Converts raw broker enum names (like "SYMBOL_TRADE_CALC_MODE_CFD_LEVERAGE")
// into readable UI labels (like "CFD Leverage") while preserving known acronyms.
export const titleCase = (value: string): string => {
  const cached = titleCaseCache.get(value);
  if (cached !== undefined) return cached;
  const formatted = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^SYMBOL_/i, '')
    .replace(
      /^(?:TRADE_CALC_MODE|CALC_MODE|TRADE_MODE|TRADE_EXECUTION|TRADE_EXEMODE|ORDER_GTC_MODE|ORDER_MODE|ORDERS|ORDER|FILLING|EXPIRATION|SWAP_MODE|CHART_MODE|OPTION_MODE|OPTION_RIGHT)_/i,
      '',
    )
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, character => character.toUpperCase())
    .replace(/\bCfd\b/g, 'CFD')
    .replace(/\bExch\b/g, 'Exchange')
    .replace(/\bForts\b/g, 'FORTS')
    .replace(/\bMoex\b/g, 'MOEX')
    .replace(/\bGtc\b/g, 'GTC')
    .replace(/\bFok\b/g, 'FOK')
    .replace(/\bIoc\b/g, 'IOC')
    .replace(/\bBoc\b/g, 'BOC')
    .replace(/\bCloseby\b/g, 'Close By');
  if (titleCaseCache.size >= TITLE_CASE_CACHE_MAX) {
    const oldest = titleCaseCache.keys().next().value;
    if (oldest !== undefined) titleCaseCache.delete(oldest);
  }
  titleCaseCache.set(value, formatted);
  return formatted;
};

// Reads an enum mode field that may arrive as either an integer code (looked up
// in `numericLabels`) or a descriptive string (cleaned up with `titleCase`).
const readMode = (
  records: readonly IndexedSpecificationRecord[],
  keys: readonly string[],
  numericLabels: Readonly<Record<number, string>>,
): string | null => {
  const value = readRaw(records, keys);
  if (value === undefined) return null;
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d+$/.test(value.trim())
        ? Number(value)
        : null;

  if (numeric !== null && Number.isFinite(numeric)) return numericLabels[numeric] ?? String(numeric);
  if (typeof value === 'string') return titleCase(value) || null;

  return null;
};

// Decodes a broker capability field (such as allowed filling or order modes),
// handling arrays, comma/pipe strings, or integer bitmasks (bitwise flags).
const decodeFlags = (
  value: unknown,
  labels: ReadonlyArray<readonly [number, string]>,
  options: { allMask?: number; zeroLabel?: string | null } = {},
): string | null => {
  if (Array.isArray(value)) {
    const values = value
      .map(item => (typeof item === 'string' ? titleCase(item) : String(item ?? '').trim()))
      .filter(Boolean);

    return values.length > 0 ? values.join(', ') : null;
  }

  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) {
    const values = value
      .split(/[,|]/)
      .map(item => titleCase(item))
      .filter(Boolean);

    return values.length > 0 ? values.join(', ') : null;
  }

  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  if (options.allMask !== undefined && (numeric & options.allMask) === options.allMask) return 'All';
  if (numeric === 0) return options.zeroLabel === undefined ? 'None' : options.zeroLabel;
  const values = labels.filter(([flag]) => (numeric & flag) === flag).map(([, label]) => label);

  return values.length > 0 ? values.join(', ') : String(numeric);
};

const buildNormalizedAliasMap = (record: Record<string, unknown>): Map<string, unknown> => {
  const map = new Map<string, unknown>();
  for (const key in record) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const norm = normalizeAliasKey(key);
    if (!map.has(norm)) {
      map.set(norm, record[key]);
    }
  }
  return map;
};

// Looks up a key inside a single object ignoring case and punctuation.
const findRecordValue = (
  record: Record<string, unknown>,
  aliases: readonly string[],
  preindexed?: Map<string, unknown>,
): unknown => {
  for (let i = 0; i < aliases.length; i += 1) {
    const exact = record[aliases[i]];
    if (exact !== undefined) return exact;
  }

  const index = preindexed ?? buildNormalizedAliasMap(record);
  for (let i = 0; i < aliases.length; i += 1) {
    const hit = index.get(normalizeAliasKey(aliases[i]));
    if (hit !== undefined) return hit;
  }

  return undefined;
};

// Converts a weekday number (0 = Sunday .. 6 = Saturday) or name/alias into a
// canonical WeekdayKey.
const normalizeWeekday = (value: unknown): WeekdayKey | null => {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < WEEKDAYS.length) {
    return WEEKDAYS[value].key;
  }

  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (/^[0-6]$/.test(normalized)) return WEEKDAYS[Number(normalized)].key;

  return (
    WEEKDAYS.find(
      day =>
        day.key === normalized ||
        day.label.toLowerCase() === normalized ||
        day.aliases.some(alias => alias === normalized),
    )?.key ?? null
  );
};

// Reads a weekday-keyed entry from an object using its full name or short alias.
const readDayValue = (
  record: Record<string, unknown>,
  day: (typeof WEEKDAYS)[number],
  preindexed?: Map<string, unknown>,
): unknown => findRecordValue(record, [day.key, day.label, ...day.aliases], preindexed);

// Extracts daily overnight swap multipliers (Monday-Sunday) from either a map,
// an array, flat per-day fields, or a single triple-swap rollover day setting
// (e.g. Wednesday = 3x, other weekdays = 1x).
const buildSwapRates = (
  records: readonly IndexedSpecificationRecord[],
): Partial<Record<WeekdayKey, number | string>> => {
  const rates: Partial<Record<WeekdayKey, number | string>> = {};
  const candidate = readRaw(records, [
    'swap_rates',
    'swapRates',
    'swap_multipliers',
    'swapMultipliers',
  ]);

  const candidateRecord = asRecord(candidate);

  // 1) Read from a structured object or array of per-day multipliers when present.
  if (candidateRecord) {
    const candidateIndex = buildNormalizedAliasMap(candidateRecord);
    WEEKDAYS.forEach(day => {
      const value = readDayValue(candidateRecord, day, candidateIndex);
      const numeric =
        typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
      if (Number.isFinite(numeric)) rates[day.key] = numeric;
      else if (typeof value === 'string' && value.trim()) rates[day.key] = value.trim();
    });
  } else if (Array.isArray(candidate)) {
    candidate.forEach(entry => {
      const record = asRecord(entry);
      if (!record) return;
      const day = normalizeWeekday(record.day ?? record.weekday ?? record.name);
      const value = record.rate ?? record.multiplier ?? record.value;
      if (!day) return;
      const numeric = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(numeric)) rates[day] = numeric;
      else if (typeof value === 'string' && value.trim()) rates[day] = value.trim();
    });
  }

  // 2) Fill any missing days from flat fields such as `swap_rate_wednesday`.
  WEEKDAYS.forEach(day => {
    if (rates[day.key] !== undefined) return;
    const value = readRaw(records, [
      `swap_rate_${day.key}`,
      `swapRate${day.label}`,
      `swap_${day.key}`,
      `${day.key}_swap_multiplier`,
    ]);

    const numeric = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(numeric)) rates[day.key] = numeric;
    else if (typeof value === 'string' && value.trim()) rates[day.key] = value.trim();
  });

  // 3) If no per-day table exists, derive standard 1x weekdays + 3x rollover day
  // (triple swap covers weekend settlement days).
  if (Object.keys(rates).length === 0) {
    const rawRollover = readRaw(records, [
      'swap_rollover3days',
      'swapRollover3Days',
      'swap_rollover_day',
      'swapRolloverDay',
      'swap_rollover_3days',
      'swapRollover_3Days',
      'swap_rollover3_days',
      'swap_3day',
      'swap3Day',
      'swap_3days',
      'swap3Days',
      'triple_swap_day',
      'tripleSwapDay',
      'three_day_swap_day',
      'threeDaySwapDay',
    ]);

    const rolloverDay = normalizeWeekday(rawRollover);
    if (rolloverDay) {
      (['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const).forEach(dayKey => {
        rates[dayKey] = dayKey === rolloverDay ? 3 : 1;
      });

      if (rolloverDay === 'sunday' || rolloverDay === 'saturday') {
        rates[rolloverDay] = 3;
      }
    }
  }

  return rates;
};

// Formats a clock timestamp (either a "HH:MM" string or seconds since midnight
// 0..86400) into a human-readable "HH:MM" clock label.
const formatClockValue = (value: unknown): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) return formatClockValue(Number(trimmed));
    return trimmed || null;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value >= 0 && value <= 86_400) {
    if (value === 86_400) return '24:00';
    const minutes = Math.floor(value / 60);
    return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  return String(value);
};

// Normalizes any session time representation ([start, end] tuple, list of
// objects with start/end keys, or pre-formatted strings) into "HH:MM-HH:MM" strings.
const formatSessionRanges = (value: unknown): string[] => {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) {
    if (
      value.length === 2 &&
      value.every(entry => typeof entry === 'string' || typeof entry === 'number') &&
      value.every(entry => !String(entry).includes('-'))
    ) {
      const start = formatClockValue(value[0]);
      const end = formatClockValue(value[1]);
      if (start && end) return [`${start}-${end}`];
    }

    return value.flatMap(formatSessionRanges);
  }

  const record = asRecord(value);
  if (!record) {
    const formatted = formatClockValue(value);
    return formatted ? [formatted] : [];
  }

  const nested = record.sessions ?? record.ranges ?? record.periods;
  if (nested !== undefined) return formatSessionRanges(nested);
  const start = formatClockValue(
    record.start ??
      record.from ??
      record.open ??
      record.start_time ??
      record.startTime ??
      record.start_seconds ??
      record.startSeconds ??
      record.open_seconds ??
      record.openSeconds,
  );

  const end = formatClockValue(
    record.end ??
      record.to ??
      record.close ??
      record.end_time ??
      record.endTime ??
      record.end_seconds ??
      record.endSeconds ??
      record.close_seconds ??
      record.closeSeconds,
  );

  if (start && end) return [`${start}-${end}`];
  const valueText = formatClockValue(record.value ?? record.time);

  return valueText ? [valueText] : [];
};

// Formats a backend start/end clock pair (converting PostgreSQL TIME midnight end "00:00"
// into "24:00" as used by `symbol_sessions` in `broker-backend-v2-tcp-new`).
const formatSessionPairRange = (rawStart: unknown, rawEnd: unknown): string | null => {
  const start = formatClockValue(rawStart);
  const endRaw = formatClockValue(rawEnd);
  if (!start || !endRaw) return null;
  const end = endRaw === '00:00' ? '24:00' : endRaw;
  return `${start}-${end}`;
};

interface DaySessionBucket {
  quotes: string[];
  quotesSet: Set<string>;
  trade: string[];
  tradeSet: Set<string>;
}

const appendUniqueRanges = (
  target: string[],
  seen: Set<string>,
  additions: readonly string[],
): void => {
  for (let i = 0; i < additions.length; i += 1) {
    const entry = additions[i];
    if (entry && !seen.has(entry)) {
      seen.add(entry);
      target.push(entry);
    }
  }
};

const replaceBucketRanges = (
  bucket: DaySessionBucket,
  kind: 'quotes' | 'trade',
  next: string[],
): void => {
  const deduped: string[] = [];
  const seen = new Set<string>();
  appendUniqueRanges(deduped, seen, next);
  if (kind === 'quotes') {
    bucket.quotes = deduped;
    bucket.quotesSet = seen;
  } else {
    bucket.trade = deduped;
    bucket.tradeSet = seen;
  }
};

// Merges either a weekday-keyed object or an array of day entries into the
// Sunday-Saturday sessions map (targeting quotes, trade, or both).
const populateSessionsByDay = (
  target: Map<WeekdayKey, DaySessionBucket>,
  value: unknown,
  kind?: 'quotes' | 'trade',
): void => {
  const record = asRecord(value);

  // Branch A: payload is keyed by day name (for example `{ monday: ... }`).
  if (record) {
    const recordIndex = buildNormalizedAliasMap(record);
    WEEKDAYS.forEach(day => {
      const dayValue = readDayValue(record, day, recordIndex);
      if (dayValue === undefined) return;
      const row = target.get(day.key)!;
      const dayRecord = asRecord(dayValue);
      if (kind) {
        replaceBucketRanges(row, kind, formatSessionRanges(dayValue));
      } else {
        const dayIndex = dayRecord ? buildNormalizedAliasMap(dayRecord) : undefined;
        const quotesValue = dayRecord
          ? findRecordValue(dayRecord, ['quotes', 'quote', 'quote_sessions', 'quoteSessions'], dayIndex)
          : undefined;

        const tradeValue = dayRecord
          ? findRecordValue(dayRecord, ['trade', 'trading', 'trade_sessions', 'tradeSessions'], dayIndex)
          : undefined;

        if (quotesValue !== undefined || tradeValue !== undefined) {
          replaceBucketRanges(row, 'quotes', formatSessionRanges(quotesValue));
          replaceBucketRanges(row, 'trade', formatSessionRanges(tradeValue));
        } else {
          const ranges = formatSessionRanges(dayValue);
          replaceBucketRanges(row, 'quotes', ranges);
          replaceBucketRanges(row, 'trade', ranges);
        }
      }
    });

    return;
  }

  // Branch B: payload is an array of per-day session objects.
  if (!Array.isArray(value)) return;
  value.forEach(entry => {
    const entryRecord = asRecord(entry);
    if (!entryRecord) return;
    const day = normalizeWeekday(
      entryRecord.day ??
        entryRecord.weekday ??
        entryRecord.day_of_week ??
        entryRecord.dayOfWeek ??
        entryRecord.name,
    );

    if (!day) return;
    const row = target.get(day)!;
    if (kind) {
      const targetList = kind === 'quotes' ? row.quotes : row.trade;
      const targetSet = kind === 'quotes' ? row.quotesSet : row.tradeSet;
      const pairRange =
        kind === 'quotes'
          ? formatSessionPairRange(
              entryRecord.quote_from ?? entryRecord.quoteFrom,
              entryRecord.quote_to ?? entryRecord.quoteTo,
            )
          : formatSessionPairRange(
              entryRecord.trade_from ?? entryRecord.tradeFrom,
              entryRecord.trade_to ?? entryRecord.tradeTo,
            );
      if (pairRange) {
        appendUniqueRanges(targetList, targetSet, [pairRange]);
        return;
      }
      appendUniqueRanges(
        targetList,
        targetSet,
        formatSessionRanges(
          entryRecord.sessions ??
            entryRecord.ranges ??
            entryRecord.periods ??
            entryRecord.value ??
            entryRecord,
        ),
      );
    } else {
      const quotePair = formatSessionPairRange(
        entryRecord.quote_from ?? entryRecord.quoteFrom,
        entryRecord.quote_to ?? entryRecord.quoteTo,
      );
      const tradePair = formatSessionPairRange(
        entryRecord.trade_from ?? entryRecord.tradeFrom,
        entryRecord.trade_to ?? entryRecord.tradeTo,
      );

      if (quotePair || tradePair) {
        if (quotePair) appendUniqueRanges(row.quotes, row.quotesSet, [quotePair]);
        if (tradePair) appendUniqueRanges(row.trade, row.tradeSet, [tradePair]);
        return;
      }

      const quotesValue =
        entryRecord.quotes ??
        entryRecord.quote ??
        entryRecord.quote_sessions ??
        entryRecord.quoteSessions;

      const tradeValue =
        entryRecord.trade ??
        entryRecord.trading ??
        entryRecord.trade_sessions ??
        entryRecord.tradeSessions;

      if (quotesValue !== undefined || tradeValue !== undefined) {
        appendUniqueRanges(row.quotes, row.quotesSet, formatSessionRanges(quotesValue));
        appendUniqueRanges(row.trade, row.tradeSet, formatSessionRanges(tradeValue));
      } else {
        const ranges = formatSessionRanges(entryRecord);
        appendUniqueRanges(row.quotes, row.quotesSet, ranges);
        appendUniqueRanges(row.trade, row.tradeSet, ranges);
      }
    }
  });
};

// Builds the full 7-day Sunday-Saturday session schedule by merging combined
// `sessions` first and then applying separate `quote_sessions` / `trade_sessions`.
const buildSessions = (
  records: readonly IndexedSpecificationRecord[],
): SymbolSpecificationSession[] => {
  const byDay = new Map<WeekdayKey, DaySessionBucket>(
    WEEKDAYS.map(day => [
      day.key,
      { quotes: [], quotesSet: new Set<string>(), trade: [], tradeSet: new Set<string>() },
    ]),
  );

  populateSessionsByDay(
    byDay,
    readRaw(records, ['sessions', 'market_sessions', 'marketSessions']),
  );

  populateSessionsByDay(
    byDay,
    readRaw(records, [
      'quote_sessions',
      'quoteSessions',
      'sessions_quotes',
      'sessionsQuotes',
    ]),
    'quotes',
  );

  populateSessionsByDay(
    byDay,
    readRaw(records, [
      'trade_sessions',
      'tradeSessions',
      'sessions_trade',
      'sessionsTrade',
    ]),
    'trade',
  );

  return WEEKDAYS.map(day => {
    const bucket = byDay.get(day.key)!;
    return { day: day.key, label: day.label, quotes: bucket.quotes, trade: bucket.trade };
  });
};

// Parses a standalone number or numeric string into a finite number, or null.
const readNullableNumber = (value: unknown): number | null => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// Formats one boundary of a tiered volume/notional range with space thousands
// separators (for example 100000 -> "100 000").
const formatMarginRangeBound = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const raw = String(value);
    const [integer, fraction] = raw.split('.');
    const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

    return fraction === undefined ? grouped : `${grouped}.${fraction}`;
  }

  if (typeof value !== 'string') return null;
  const trimmed = value.trim();

  return trimmed || null;
};

// Builds a human-readable tier range label (such as "0 - 100 000" or ">= 500 000")
// from explicit range labels, tuples, or separate from/to fields.
const readMarginRange = (record: Record<string, unknown>): string | null => {
  const explicit =
    record.range_label ??
    record.rangeLabel ??
    record.notional_range ??
    record.notionalRange ??
    record.volume_range ??
    record.volumeRange ??
    record.range;

  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  if (Array.isArray(explicit) && explicit.length >= 2) {
    const from = formatMarginRangeBound(explicit[0]);
    const to = formatMarginRangeBound(explicit[1]);
    if (from && to) return `${from} - ${to}`;
  }

  const rangeRecord = asRecord(explicit);
  const from = formatMarginRangeBound(
    record.notional_from ??
      record.notionalFrom ??
      record.notional_value_from ??
      record.notionalValueFrom ??
      record.volume_from ??
      record.volumeFrom ??
      record.range_from ??
      record.rangeFrom ??
      record.turnover_from ??
      record.turnoverFrom ??
      record.minimum ??
      record.min ??
      record.from ??
      rangeRecord?.from ??
      rangeRecord?.minimum ??
      rangeRecord?.min,
  );

  const to = formatMarginRangeBound(
    record.notional_to ??
      record.notionalTo ??
      record.notional_value_to ??
      record.notionalValueTo ??
      record.volume_to ??
      record.volumeTo ??
      record.range_to ??
      record.rangeTo ??
      record.turnover_to ??
      record.turnoverTo ??
      record.maximum ??
      record.max ??
      record.to ??
      rangeRecord?.to ??
      rangeRecord?.maximum ??
      rangeRecord?.max,
  );

  if (from && to) return `${from} - ${to}`;
  if (from) return `>= ${from}`;
  if (to) return `<= ${to}`;

  return null;
};

// Parses a single margin-rate entry into a normalized row, returning null when
// none of the four numeric margin columns (initial/maintenance, rate/per-lot) exist.
const buildMarginRate = (
  value: unknown,
  fallbackLabel: string,
  inheritedCurrency: string | null,
): SymbolSpecificationMarginRate | null => {
  const record = asRecord(value);
  if (!record) return null;
  const labelValue =
    record.label ?? record.name ?? record.order_type ?? record.orderType ?? record.type;
  const label =
    typeof labelValue === 'string' && labelValue.trim()
      ? titleCase(labelValue)
      : titleCase(fallbackLabel);

  const initial = readNullableNumber(
    record.initial ??
      record.initial_rate ??
      record.initialRate ??
      record.initial_margin_rate ??
      record.initialMarginRate ??
      record.rate,
  );

  const maintenance = readNullableNumber(
    record.maintenance ??
      record.maintenance_rate ??
      record.maintenanceRate ??
      record.maintenance_margin_rate ??
      record.maintenanceMarginRate,
  );

  const initialPerLot = readNullableNumber(
    record.initial_per_lot ??
      record.initialPerLot ??
      record.initial_value ??
      record.initialValue ??
      record.initial_margin_per_lot ??
      record.initialMarginPerLot,
  );

  const maintenancePerLot = readNullableNumber(
    record.maintenance_per_lot ??
      record.maintenancePerLot ??
      record.maintenance_value ??
      record.maintenanceValue ??
      record.maintenance_margin_per_lot ??
      record.maintenanceMarginPerLot,
  );

  const currencyValue = record.currency ?? record.margin_currency ?? record.marginCurrency;
  const currency =
    typeof currencyValue === 'string' && currencyValue.trim()
      ? currencyValue.trim()
      : inheritedCurrency;

  if ([initial, maintenance, initialPerLot, maintenancePerLot].every(entry => entry === null)) {
    return null;
  }

  const sharedApproximate =
    parseBoolean(record.per_lot_approximate ?? record.perLotApproximate) ?? false;

  return {
    label,
    range: readMarginRange(record),
    initial,
    maintenance,
    initialPerLot,
    maintenancePerLot,
    initialPerLotApproximate:
      parseBoolean(record.initial_per_lot_approximate ?? record.initialPerLotApproximate) ??
      sharedApproximate,
    maintenancePerLotApproximate:
      parseBoolean(
        record.maintenance_per_lot_approximate ?? record.maintenancePerLotApproximate,
      ) ?? sharedApproximate,
    currency,
  };
};

// Container-level metadata keys skipped when recursively walking a margin-rates
// object so they are not mistaken for order-type rate rows.
const MARGIN_RATE_METADATA_KEYS = new Set(
  [
    'mode',
    'marginmode',
    'ratemode',
    'schedulemode',
    'floating',
    'isfloating',
    'basis',
    'marginbasis',
    'ratebasis',
    'notionalbasis',
    'calculationbasis',
    'currency',
    'currencycode',
    'margincurrency',
    'asof',
    'effectiveat',
    'publishedat',
    'calculatedat',
    'timestamp',
  ].map(normalizeSpecificationKey),
);

// Recursively flattens arrays, grouped tiers, or keyed order-type maps (such as
// `{ market_buy: ..., buy_limit: ... }`) into a bounded list of margin rate rows.
const collectMarginRatesInto = (
  value: unknown,
  fallbackLabel: string,
  inheritedCurrency: string | null,
  acc: { items: SymbolSpecificationMarginRate[]; truncatedCount: number },
  depth = 0,
): void => {
  if (depth > 8) return;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectMarginRatesInto(value[i], fallbackLabel, inheritedCurrency, acc, depth + 1);
    }
    return;
  }

  const record = asRecord(value);
  if (!record) return;
  const recordCurrencyValue =
    record.currency ??
    record.currency_code ??
    record.currencyCode ??
    record.margin_currency ??
    record.marginCurrency;

  const recordCurrency =
    typeof recordCurrencyValue === 'string' && recordCurrencyValue.trim()
      ? recordCurrencyValue.trim()
      : inheritedCurrency;

  // If this object itself has numeric margin columns, treat it as a leaf row.
  const direct = buildMarginRate(value, fallbackLabel, recordCurrency);
  if (direct) {
    if (acc.items.length < MAX_SPEC_SECTION_ITEMS) {
      acc.items.push(direct);
    } else {
      acc.truncatedCount += 1;
    }
    return;
  }

  // Otherwise descend into nested tier arrays or child properties keyed by order type.
  const explicitLabel =
    record.label ?? record.name ?? record.order_type ?? record.orderType ?? record.type;
  const nestedLabel =
    typeof explicitLabel === 'string' && explicitLabel.trim() ? explicitLabel : fallbackLabel;
  const nestedRates =
    record.tiers ??
    record.ranges ??
    record.rates ??
    record.values ??
    record.groups ??
    record.rows ??
    record.entries;

  if (nestedRates !== undefined) {
    collectMarginRatesInto(nestedRates, nestedLabel, recordCurrency, acc, depth + 1);
    return;
  }

  for (const key in record) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    if (MARGIN_RATE_METADATA_KEYS.has(normalizeSpecificationKey(key))) continue;
    collectMarginRatesInto(record[key], key, recordCurrency, acc, depth + 1);
  }
};

// Reads a margin-rate metadata descriptor (mode, basis, or currency) from the
// nested margin container first, falling back to top-level specification fields.
const readMarginRateDescriptor = (
  containerRecords: readonly IndexedSpecificationRecord[] | null,
  containerKeys: readonly string[],
  records: readonly IndexedSpecificationRecord[],
  rootKeys: readonly string[],
): string | null =>
  (containerRecords ? readString(containerRecords, containerKeys) : null) ??
  readString(records, rootKeys);

// Extracts the full Margin Rates table plus its header metadata (floating/fixed
// mode, calculation basis, shared currency, and effective timestamp).
const buildMarginRateSection = (
  records: readonly IndexedSpecificationRecord[],
): SymbolSpecificationMarginRateSection => {
  const value = readRaw(records, [
    'margin_rates',
    'marginRates',
    'order_margin_rates',
    'orderMarginRates',
  ]);

  // Read container-level descriptors (floating vs fixed mode, basis, currency, and as-of date).
  const container = asRecord(value);
  const containerRecords = container ? [buildIndexedSpecificationRecord(container)] : null;
  const explicitMode = readMarginRateDescriptor(
    containerRecords,
    ['mode', 'margin_mode', 'marginMode', 'rate_mode', 'rateMode', 'schedule_mode', 'scheduleMode'],
    records,
    ['margin_rates_mode', 'marginRatesMode', 'margin_rate_mode', 'marginRateMode'],
  );

  const floating = containerRecords
    ? readBoolean(containerRecords, ['floating', 'is_floating', 'isFloating'])
    : readBoolean(records, ['margin_rates_floating', 'marginRatesFloating']);

  const mode = explicitMode ?? (floating === null ? null : floating ? 'floating' : 'fixed');
  const basis = readMarginRateDescriptor(
    containerRecords,
    [
      'basis',
      'margin_basis',
      'marginBasis',
      'rate_basis',
      'rateBasis',
      'notional_basis',
      'notionalBasis',
      'calculation_basis',
      'calculationBasis',
    ],
    records,
    ['margin_rates_basis', 'marginRatesBasis', 'margin_rate_basis', 'marginRateBasis'],
  );

  const currency = readMarginRateDescriptor(
    containerRecords,
    ['currency', 'currency_code', 'currencyCode', 'margin_currency', 'marginCurrency'],
    records,
    ['margin_rates_currency', 'marginRatesCurrency', 'margin_rate_currency', 'marginRateCurrency'],
  );

  const rawAsOf =
    (containerRecords
      ? readRaw(
          containerRecords,
          [
            'as_of',
            'asOf',
            'effective_at',
            'effectiveAt',
            'published_at',
            'publishedAt',
            'calculated_at',
            'calculatedAt',
            'timestamp',
          ],
        )
      : undefined) ??
    readRaw(records, [
      'margin_rates_as_of',
      'marginRatesAsOf',
      'margin_rate_as_of',
      'marginRateAsOf',
      'margin_rates_effective_at',
      'marginRatesEffectiveAt',
    ]);

  // Collect all margin rows (capped at MAX_SPEC_SECTION_ITEMS) and infer a single shared currency if every row agrees.
  const acc: { items: SymbolSpecificationMarginRate[]; truncatedCount: number } = {
    items: [],
    truncatedCount: 0,
  };
  collectMarginRatesInto(value, 'Rate', currency, acc);
  let rates = acc.items;
  if (rates.length === 0) {
    const flatOrderCols: ReadonlyArray<readonly [string, string, string]> = [
      ['Buy', 'margin_rate_buy', 'margin_rate_maintenance_buy'],
      ['Sell', 'margin_rate_sell', 'margin_rate_maintenance_sell'],
      ['Buy Limit', 'margin_rate_buy_limit', 'margin_rate_maintenance_buy_limit'],
      ['Sell Limit', 'margin_rate_sell_limit', 'margin_rate_maintenance_sell_limit'],
      ['Buy Stop', 'margin_rate_buy_stop', 'margin_rate_maintenance_buy_stop'],
      ['Sell Stop', 'margin_rate_sell_stop', 'margin_rate_maintenance_sell_stop'],
      ['Buy Stop Limit', 'margin_rate_buy_stop_limit', 'margin_rate_maintenance_buy_stop_limit'],
      ['Sell Stop Limit', 'margin_rate_sell_stop_limit', 'margin_rate_maintenance_sell_stop_limit'],
    ];
    rates = flatOrderCols.flatMap(([label, initKey, maintKey]) => {
      const initial = readNumber(records, [initKey]);
      const maintenance = readNumber(records, [maintKey]);
      if (initial === null && maintenance === null) return [];
      return [
        {
          label,
          range: null,
          initial,
          maintenance,
          initialPerLot: null,
          maintenancePerLot: null,
          initialPerLotApproximate: false,
          maintenancePerLotApproximate: false,
          currency,
        },
      ];
    });
  }
  const rowCurrencies = [
    ...new Set(rates.map(rate => rate.currency).filter((entry): entry is string => Boolean(entry))),
  ];

  const resolvedCurrency = currency ?? (rowCurrencies.length === 1 ? rowCurrencies[0] : null);

  return {
    rates:
      resolvedCurrency === currency
        ? rates
        : rates.map(rate => ({ ...rate, currency: rate.currency ?? resolvedCurrency })),
    truncatedCount: acc.truncatedCount,
    mode,
    basis,
    currency: resolvedCurrency,
    asOf: typeof rawAsOf === 'number' || typeof rawAsOf === 'string' ? rawAsOf : null,
  };
};

// Converts a string or finite number to a displayable non-empty string.
const displayScalar = (value: unknown): string | null => {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
};

// Formats a single scalar or an array of scalars as a comma-separated list.
const displayList = (value: unknown): string | null => {
  if (Array.isArray(value)) {
    const entries = value.map(displayScalar).filter((entry): entry is string => Boolean(entry));
    return entries.length > 0 ? entries.join(', ') : null;
  }

  return displayScalar(value);
};

// Parses one commission fee row (combining amount, currency, and unit when no
// pre-formatted display string is provided).
const buildCommissionTier = (value: unknown): SymbolSpecificationCommissionTier | null => {
  const record = asRecord(value);
  if (!record) {
    const scalar = displayScalar(value);
    return scalar ? { label: null, range: null, value: scalar } : null;
  }

  const explicitDisplay = displayScalar(
    record.value_display ?? record.valueDisplay ?? record.display ?? record.description,
  );

  const amount = displayScalar(record.value ?? record.amount ?? record.rate ?? record.commission);
  const currency = displayScalar(record.currency ?? record.currency_code ?? record.currencyCode);
  const unit = displayScalar(record.unit ?? record.per ?? record.measure);
  const renderedValue = explicitDisplay ?? [amount, currency, unit].filter(Boolean).join(' ');
  if (!renderedValue) return null;

  return {
    label: displayScalar(record.label ?? record.name ?? record.type),
    range: readMarginRange(record),
    value: renderedValue,
  };
};

// Builds grouped commission schedules from structured schedule arrays/objects,
// falling back to a single flat `commission_per_lot` field if present.
// Capped at MAX_SPEC_SECTION_ITEMS tiers total so pathological payloads stay bounded.
const buildCommissionSchedules = (
  records: readonly IndexedSpecificationRecord[],
): { schedules: SymbolSpecificationCommissionSchedule[]; truncatedCount: number } => {
  const raw = readRaw(records, [
    'commission_schedules',
    'commissionSchedules',
    'commissions',
    'commission_schedule',
    'commissionSchedule',
  ]);

  const scheduleValues = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const schedules: SymbolSpecificationCommissionSchedule[] = [];
  let totalTiers = 0;
  let truncatedCount = 0;

  for (let index = 0; index < scheduleValues.length; index += 1) {
    const entry = scheduleValues[index];
    const record = asRecord(entry);
    if (!record) {
      const tier = buildCommissionTier(entry);
      if (tier) {
        if (totalTiers < MAX_SPEC_SECTION_ITEMS) {
          schedules.push({ title: 'Commission', description: null, tiers: [tier] });
          totalTiers += 1;
        } else {
          truncatedCount += 1;
        }
      }
      continue;
    }

    const nested = record.tiers ?? record.ranges ?? record.rows ?? record.entries;
    const tierValues = Array.isArray(nested) ? nested : nested === undefined ? [record] : [nested];
    const tiers: SymbolSpecificationCommissionTier[] = [];
    for (let t = 0; t < tierValues.length; t += 1) {
      const tierValue = tierValues[t];
      if (Array.isArray(tierValue)) {
        for (let k = 0; k < tierValue.length; k += 1) {
          const tier = buildCommissionTier(tierValue[k]);
          if (!tier) continue;
          if (totalTiers < MAX_SPEC_SECTION_ITEMS) {
            tiers.push(tier);
            totalTiers += 1;
          } else {
            truncatedCount += 1;
          }
        }
      } else {
        const tier = buildCommissionTier(tierValue);
        if (!tier) continue;
        if (totalTiers < MAX_SPEC_SECTION_ITEMS) {
          tiers.push(tier);
          totalTiers += 1;
        } else {
          truncatedCount += 1;
        }
      }
    }

    if (tiers.length === 0) continue;
    const title =
      displayScalar(record.title ?? record.name ?? record.label) ??
      (index === 0 ? 'Commission' : `Commission ${index + 1}`);

    const explicitDescription = displayScalar(record.description ?? record.summary);
    const descriptor = [
      displayScalar(record.charge_mode ?? record.chargeMode ?? record.timing),
      displayScalar(record.basis ?? record.calculation_basis ?? record.calculationBasis),
      displayScalar(record.direction ?? record.deal_direction ?? record.dealDirection),
    ]
      .filter((part): part is string => Boolean(part))
      .map(part => titleCase(part).toLowerCase())
      .join(', ');

    schedules.push({ title, description: explicitDescription ?? (descriptor || null), tiers });
  }

  if (schedules.length > 0) return { schedules, truncatedCount };
  const scalar = readRaw(records, ['commission', 'commission_per_lot', 'commissionPerLot']);
  const tier = buildCommissionTier(scalar);

  return {
    schedules: tier ? [{ title: 'Commission', description: null, tiers: [tier] }] : [],
    truncatedCount: 0,
  };
};

// Parses paired spread-margin definitions (Leg A vs Leg B with optional margin rule),
// capped at MAX_SPEC_SECTION_ITEMS entries.
const buildMarginSpreads = (
  records: readonly IndexedSpecificationRecord[],
): { spreads: SymbolSpecificationMarginSpread[]; truncatedCount: number } => {
  const raw = readRaw(records, [
    'margin_spreads',
    'marginSpreads',
    'spread_definitions',
    'spreadDefinitions',
    'spreads',
  ]);

  const container = asRecord(raw);
  const values = Array.isArray(raw)
    ? raw
    : Array.isArray(container?.rows)
      ? container.rows
      : Array.isArray(container?.entries)
        ? container.entries
        : [];

  const spreads: SymbolSpecificationMarginSpread[] = [];
  let truncatedCount = 0;

  for (let index = 0; index < values.length; index += 1) {
    const record = asRecord(values[index]);
    if (!record) continue;
    const legA = displayList(
      record.leg_a ?? record.legA ?? record.a ?? record.first_leg ?? record.firstLeg,
    );

    const legB = displayList(
      record.leg_b ?? record.legB ?? record.b ?? record.second_leg ?? record.secondLeg,
    );

    if (!legA || !legB) continue;
    if (spreads.length >= MAX_SPEC_SECTION_ITEMS) {
      truncatedCount += 1;
      continue;
    }

    const explicitMargin = displayScalar(
      record.margin_display ?? record.marginDisplay ?? record.margin,
    );

    const marginType = displayScalar(record.margin_type ?? record.marginType ?? record.type);
    const initial = displayScalar(
      record.initial_margin ?? record.initialMargin ?? record.initial,
    );

    const maintenance = displayScalar(
      record.maintenance_margin ?? record.maintenanceMargin ?? record.maintenance,
    );

    const currency = displayScalar(record.currency);
    const valuesText =
      initial || maintenance
        ? [initial ?? '', maintenance ?? '', currency].filter(Boolean).join(' / ')
        : null;

    spreads.push({
      name: displayScalar(record.name ?? record.label ?? record.title) ?? `Spread ${index + 1}`,
      legA,
      legB,
      margin:
        explicitMargin ??
        ([marginType ? titleCase(marginType) : null, valuesText].filter(Boolean).join(': ') ||
          null),
    });
  }

  return { spreads, truncatedCount };
};

// Standard MT5-compatible numeric codes for how profit and margin are calculated.
const CALCULATION_MODES: Readonly<Record<number, string>> = {
  0: 'Forex',
  1: 'Futures',
  2: 'CFD',
  3: 'CFD Index',
  4: 'CFD Leverage',
  5: 'Forex no leverage',
  32: 'Exchange stocks',
  33: 'Exchange futures',
  34: 'Exchange options',
  35: 'Exchange futures FORTS',
  36: 'Exchange options margin',
  37: 'Exchange bonds',
  38: 'Exchange stocks MOEX',
  39: 'Exchange bonds MOEX',
  64: 'Collateral',
};

// Standard MT5-compatible numeric codes for how overnight swap fees are calculated.
const SWAP_MODES: Readonly<Record<number, string>> = {
  0: 'Disabled',
  1: 'In points',
  2: 'Base currency',
  3: 'Margin currency',
  4: 'Deposit currency',
  5: 'Interest current price',
  6: 'Interest open price',
  7: 'Reopen close price',
  8: 'Reopen Bid price',
  9: 'Profit currency',
};

// Resolves the swap calculation unit (for example "In points" or the concrete
// currency code like "USD" when the broker specifies currency-based swaps).
const readSwapMode = (
  records: readonly IndexedSpecificationRecord[],
  currencies: {
    base: string | null;
    margin: string | null;
    profit: string | null;
    deposit: string | null;
  },
): string | null => {
  const resolved = readString(records, [
    'swap_type_display',
    'swapTypeDisplay',
    'swap_display',
    'swapDisplay',
  ]);

  if (resolved) return resolved;
  const raw = readRaw(records, ['swap_mode', 'swapMode', 'swap_type', 'swapType']);
  const numeric =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^-?\d+$/.test(raw.trim())
        ? Number(raw)
        : null;

  const enumName = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (
    enumName === 'POINTS' ||
    enumName === 'IN_POINTS' ||
    enumName === 'IN POINTS' ||
    enumName.endsWith('_POINTS')
  ) {
    return 'In points';
  }

  // When swap mode points to a currency slot, show the actual currency symbol if known.
  if (enumName.includes('CURRENCY_SYMBOL') && currencies.base) return currencies.base;
  if (enumName.includes('CURRENCY_MARGIN') && currencies.margin) return currencies.margin;
  if (enumName.includes('CURRENCY_DEPOSIT') && currencies.deposit) return currencies.deposit;
  if (enumName.includes('CURRENCY_PROFIT') && currencies.profit) return currencies.profit;
  if (numeric === 2 && currencies.base) return currencies.base;
  if (numeric === 3 && currencies.margin) return currencies.margin;
  if (numeric === 4 && currencies.deposit) return currencies.deposit;
  if (numeric === 9 && currencies.profit) return currencies.profit;

  return readMode(records, ['swap_mode', 'swapMode', 'swap_type', 'swapType'], SWAP_MODES);
};

// Reads which day of the week charges the 3-day rollover swap (often Wednesday).
const readSwapRolloverDay = (records: readonly IndexedSpecificationRecord[]): string | null => {
  const value = readRaw(records, [
    'swap_rollover3days',
    'swapRollover3Days',
    'swap_rollover_day',
    'swapRolloverDay',
    'swap_rollover_3days',
    'swapRollover_3Days',
    'swap_rollover3_days',
    'swap_3day',
    'swap3Day',
    'swap_3days',
    'swap3Days',
    'triple_swap_day',
    'tripleSwapDay',
    'three_day_swap_day',
    'threeDaySwapDay',
  ]);

  const day = normalizeWeekday(value);

  return day
    ? WEEKDAYS.find(entry => entry.key === day)!.label
    : typeof value === 'string'
      ? titleCase(value)
      : null;
};

// Extracts a clean human-readable description (for example "Euro vs US Dollar")
// while filtering out placeholders that just repeat the raw ticker code.
const readSpecificationDescription = (
  records: readonly IndexedSpecificationRecord[],
): string | null => {
  const symbolFromRecords = readString(records, ['symbol', 'id']) ?? '';
  const keys = ['description', 'display_name', 'displayName', 'full_name', 'fullName'] as const;

  for (let i = 0; i < records.length; i += 1) {
    const { raw, normalized } = records[i];
    const recordSymbol =
      typeof raw.symbol === 'string' && raw.symbol.trim()
        ? raw.symbol.trim()
        : symbolFromRecords;

    for (let k = 0; k < keys.length; k += 1) {
      const value = raw[keys[k]];
      if (typeof value !== 'string') continue;
      const result = normalizeSymbolDescriptionText(recordSymbol, value);
      if (result) return result;
    }

    for (let k = 0; k < keys.length; k += 1) {
      const value = normalized.get(normalizeSpecificationKey(keys[k]));
      if (typeof value !== 'string') continue;
      const result = normalizeSymbolDescriptionText(recordSymbol, value);
      if (result) return result;
    }

    if (recordSymbol && typeof raw.name === 'string') {
      const result = normalizeSymbolDescriptionText(recordSymbol, raw.name);
      if (result) return result;
    }
  }

  return null;
};

const NO_SPEC_OBJECT_SENTINEL: object = Object.freeze({});
const snapshotCacheByInstrument = new WeakMap<
  object,
  WeakMap<object, SymbolSpecificationSnapshot>
>();

const buildUncachedSymbolSpecificationSnapshot = (
  instrument?: unknown,
  fallbackInstrument?: unknown,
): SymbolSpecificationSnapshot => {
  // Separate authoritative contract records from identity-only fallback records.
  const records = collectSpecificationRecords(instrument);
  const identityRecords = [...records, ...collectSpecificationRecords(fallbackInstrument)];
  const digits = readNumber(records, ['digits', 'precision', 'pip_position', 'pipPosition']);
  const rawTradeMode = readMode(records, ['trade_mode', 'tradeMode'], {
    0: 'Disabled',
    1: 'Long only',
    2: 'Short only',
    3: 'Close only',
    4: 'Full access',
  });
  const normalizedTradeModeKey = rawTradeMode?.trim().toLowerCase() ?? '';
  const tradeMode =
    normalizedTradeModeKey === 'full' || normalizedTradeModeKey === 'full access'
      ? 'Full access'
      : normalizedTradeModeKey === 'close only'
        ? 'Close only'
        : normalizedTradeModeKey === 'long only'
          ? 'Long only'
          : normalizedTradeModeKey === 'short only'
            ? 'Short only'
            : normalizedTradeModeKey === 'disabled'
              ? 'Disabled'
              : rawTradeMode;

  // Read capability flags, contract date boundaries, margin rates, and currencies.
  const tradingEnabled = readBoolean(records, [
    'trading_enabled',
    'tradingEnabled',
    'enabled',
    'is_enabled',
    'isEnabled',
    'status',
  ]);

  const rawFillingMode = readRaw(records, [
    'filling_mode',
    'fillingMode',
    'fill_policy',
    'fillPolicy',
    'filling_modes',
    'fillingModes',
    'trade_fill_flags',
    'tradeFillFlags',
  ]);

  const rawExpirationMode = readRaw(records, [
    'expiration_mode',
    'expirationMode',
    'expiration_flags',
    'expirationFlags',
    'expir_flags',
    'expirFlags',
    'order_expiration_flags',
    'orderExpirationFlags',
  ]);

  const rawOrderMode = readRaw(records, ['order_mode', 'orderMode', 'order_flags', 'orderFlags']);
  const rawStartTime = readRaw(records, ['start_time', 'startTime']);
  const rawExpirationTime = readRaw(records, ['expiration_time', 'expirationTime']);
  const marginRateSection = buildMarginRateSection(records);
  const commissionSection = buildCommissionSchedules(records);
  const marginSpreadSection = buildMarginSpreads(records);
  const baseCurrency = readString(records, [
    'currency_base',
    'currencyBase',
    'base_currency',
    'baseCurrency',
  ]);

  const profitCurrency = readString(records, [
    'currency_profit',
    'currencyProfit',
    'profit_currency',
    'profitCurrency',
  ]);

  const marginCurrency = readString(records, [
    'currency_margin',
    'currencyMargin',
    'margin_currency',
    'marginCurrency',
  ]);

  const depositCurrency = readString(records, [
    'currency_deposit',
    'currencyDeposit',
    'deposit_currency',
    'depositCurrency',
    'account_currency',
    'accountCurrency',
  ]);

  // Assemble the full normalized snapshot with safe null defaults for absent fields.
  return {
    description: readSpecificationDescription(identityRecords),
    pageUrl: readString(identityRecords, [
      'page_url',
      'pageUrl',
      'page',
      'information_url',
      'informationUrl',
    ]),
    isin: readString(records, ['isin']),
    category: readString(records, ['category', 'asset_class', 'assetClass', 'type']),
    exchange: readString(records, [
      'exchange',
      'exchange_name',
      'exchangeName',
      'exchange_id',
      'exchangeId',
    ]),
    cfi: readString(records, [
      'cfi',
      'classification_of_financial_instruments',
      'classificationOfFinancialInstruments',
    ]),
    sector: readString(records, ['sector_name', 'sectorName', 'sector']),
    industry: readString(records, ['industry_name', 'industryName', 'industry']),
    country: readString(records, ['country', 'country_name', 'countryName']),
    digits: digits === null ? null : Math.max(0, Math.min(12, Math.trunc(digits))),
    spread: readNumber(records, ['spread', 'spread_points', 'spreadPoints']),
    fixedSpreadPoints: readNumber(records, ['fixed_spread_points', 'fixedSpreadPoints']),
    spreadFloating: readBoolean(records, [
      'spread_float',
      'spreadFloat',
      'spread_floating',
      'spreadFloating',
      'is_spread_floating',
      'isSpreadFloating',
      'spread_is_floating',
      'spreadIsFloating',
      'floating_spread',
      'floatingSpread',
    ]),
    spreadMode: readString(records, ['spread_mode', 'spreadMode', 'spread_type', 'spreadType']),
    contractSize: readNumber(records, [
      'contract_size',
      'contractSize',
      'trade_contract_size',
      'tradeContractSize',
    ]),
    contractSizeUnit: readString(records, [
      'contract_size_unit',
      'contractSizeUnit',
      'contract_unit',
      'contractUnit',
    ]),
    contractSizeDisplay: readString(records, ['contract_size_display', 'contractSizeDisplay']),
    stopsLevel: readNumber(records, [
      'stops_level',
      'stopsLevel',
      'stops_level_points',
      'stopsLevelPoints',
      'trade_stops_level',
      'tradeStopsLevel',
    ]),
    freezeLevel: readNumber(records, [
      'freeze_level',
      'freezeLevel',
      'trade_freeze_level',
      'tradeFreezeLevel',
    ]),
    tickSize: readNumber(records, [
      'tick_size',
      'tickSize',
      'trade_tick_size',
      'tradeTickSize',
      'point_size',
      'pointSize',
      'point',
    ]),
    tickValue: readNumber(records, [
      'tick_value',
      'tickValue',
      'trade_tick_value',
      'tradeTickValue',
    ]),
    tickValueProfit: readNumber(records, [
      'tick_value_profit',
      'tickValueProfit',
      'trade_tick_value_profit',
      'tradeTickValueProfit',
    ]),
    tickValueLoss: readNumber(records, [
      'tick_value_loss',
      'tickValueLoss',
      'trade_tick_value_loss',
      'tradeTickValueLoss',
    ]),
    minVolume: readNumber(records, [
      'volume_min',
      'min_volume',
      'minVolume',
      'min_lot',
      'minLot',
      'lot_min',
      'lotMin',
      'lots_min',
      'lotsMin',
    ]),
    maxVolume: readNumber(records, [
      'volume_max',
      'max_volume',
      'maxVolume',
      'max_lot',
      'maxLot',
      'lot_max',
      'lotMax',
      'lots_max',
      'lotsMax',
    ]),
    volumeStep: readNumber(records, [
      'volume_step',
      'volumeStep',
      'lot_step',
      'lotStep',
      'lots_step',
      'lotsStep',
    ]),
    volumeLimit: readNumber(records, ['volume_limit', 'volumeLimit', 'lot_limit', 'lotLimit']),
    marginRate: readNumber(records, ['margin_rate', 'marginRate']),
    marginInitial: readNumber(records, [
      'margin_initial',
      'marginInitial',
      'initial_margin',
      'initialMargin',
    ]),
    marginMaintenance: readNumber(records, [
      'margin_maintenance',
      'marginMaintenance',
      'maintenance_margin',
      'maintenanceMargin',
    ]),
    marginHedged: readNumber(records, [
      'margin_hedged',
      'marginHedged',
      'hedged_margin',
      'hedgedMargin',
    ]),
    marginHedgedUseLeg: readBoolean(records, [
      'margin_hedged_use_leg',
      'marginHedgedUseLeg',
      'hedged_margin_use_leg',
      'hedgedMarginUseLeg',
    ]),
    swapLong: readNumber(records, ['swap_long', 'swapLong']),
    swapShort: readNumber(records, ['swap_short', 'swapShort']),
    swapMode: readSwapMode(records, {
      base: baseCurrency,
      margin: marginCurrency,
      profit: profitCurrency,
      deposit: depositCurrency,
    }),
    swapRolloverDay: readSwapRolloverDay(records),
    swapRates: buildSwapRates(records),
    commission: readNumber(records, ['commission', 'commission_per_lot', 'commissionPerLot']),
    tradingEnabled,
    chartMode: readMode(records, ['chart_mode', 'chartMode'], {
      0: 'By bid price',
      1: 'By last price',
      2: 'By ask price',
    }),
    tradeMode,
    calculationMode: readMode(
      records,
      [
        'trade_calc_mode',
        'tradeCalcMode',
        'calculation_mode',
        'calculationMode',
        'calc_mode',
        'calcMode',
      ],
      CALCULATION_MODES,
    ),
    executionMode: readMode(
      records,
      [
        'trade_exemode',
        'tradeExeMode',
        'trade_execution',
        'tradeExecution',
        'execution_mode',
        'executionMode',
      ],
      {
        0: 'Request',
        1: 'Instant',
        2: 'Market',
        3: 'Exchange',
      },
    ),
    gtcMode: readMode(records, ['order_gtc_mode', 'orderGtcMode', 'gtc_mode', 'gtcMode'], {
      0: 'Good till cancelled',
      1: 'Good till today including SL/TP',
      2: 'Good till today excluding SL/TP',
    }),
    fillingMode:
      rawFillingMode === undefined
        ? null
        : decodeFlags(
            rawFillingMode,
            [
              [1, 'Fill or Kill'],
              [2, 'Immediate or Cancel'],
              [4, 'Book or Cancel'],
            ],
            { zeroLabel: null },
          ),
    expirationMode:
      rawExpirationMode === undefined
        ? null
        : decodeFlags(
            rawExpirationMode,
            [
              [1, 'GTC'],
              [2, 'Intraday'],
              [4, 'Specified time'],
              [8, 'Date'],
            ],
            { allMask: 15 },
          ),
    orderMode:
      rawOrderMode === undefined
        ? null
        : decodeFlags(
            rawOrderMode,
            [
              [1, 'Market'],
              [2, 'Limit'],
              [4, 'Stop'],
              [8, 'Stop limit'],
              [16, 'Stop Loss'],
              [32, 'Take Profit'],
              [64, 'Close By'],
            ],
            { allMask: 127 },
          ),
    baseCurrency,
    profitCurrency,
    marginCurrency,
    depositCurrency,
    subscription: readString(records, [
      'subscription',
      'subscription_status',
      'subscriptionStatus',
    ]),
    ticksHistory: readString(records, [
      'ticks_history',
      'ticksHistory',
      'tick_history',
      'tickHistory',
    ]),
    liquidityRate: readNumber(records, [
      'trade_liquidity_rate',
      'tradeLiquidityRate',
      'liquidity_rate',
      'liquidityRate',
    ]),
    sessions: buildSessions(records),
    sessionTimeZone: readString(records, [
      'session_time_zone',
      'sessionTimeZone',
      'symbol_timezone',
      'symbolTimezone',
      'server_time_zone',
      'serverTimeZone',
    ]),
    marginRates: marginRateSection.rates,
    marginRatesMode: marginRateSection.mode,
    marginRatesBasis: marginRateSection.basis,
    marginRatesCurrency: marginRateSection.currency,
    marginRatesAsOf: marginRateSection.asOf,
    startTime:
      typeof rawStartTime === 'number' || typeof rawStartTime === 'string' ? rawStartTime : null,
    expirationTime:
      typeof rawExpirationTime === 'number' || typeof rawExpirationTime === 'string'
        ? rawExpirationTime
        : null,
    faceValue: readNumber(records, ['trade_face_value', 'tradeFaceValue', 'face_value', 'faceValue']),
    accruedInterest: readNumber(records, [
      'trade_accrued_interest',
      'tradeAccruedInterest',
      'accrued_interest',
      'accruedInterest',
    ]),
    optionMode: readMode(records, ['option_mode', 'optionMode'], {
      0: 'European',
      1: 'American',
    }),
    optionRight: readMode(records, ['option_right', 'optionRight'], { 0: 'Call', 1: 'Put' }),
    underlying: readString(records, [
      'underlying',
      'basis',
      'underlying_symbol',
      'underlyingSymbol',
    ]),
    optionStrike: readNumber(records, ['option_strike', 'optionStrike']),
    commissionSchedules: commissionSection.schedules,
    marginSpreads: marginSpreadSection.spreads,
    ...(marginRateSection.truncatedCount > 0
      ? { marginRatesTruncatedCount: marginRateSection.truncatedCount }
      : {}),
    ...(commissionSection.truncatedCount > 0
      ? { commissionSchedulesTruncatedCount: commissionSection.truncatedCount }
      : {}),
    ...(marginSpreadSection.truncatedCount > 0
      ? { marginSpreadsTruncatedCount: marginSpreadSection.truncatedCount }
      : {}),
  };
};

export const EMPTY_SPECIFICATION_SNAPSHOT: SymbolSpecificationSnapshot =
  buildUncachedSymbolSpecificationSnapshot(undefined, undefined);

// Master normalizer: converts any broker's raw instrument specification payload
// into one predictable SymbolSpecificationSnapshot. WeakMap-cached by
// (instrument, fallbackInstrument) object identity so prefetched & repeated opens
// avoid recomputing the snapshot.
export const buildSymbolSpecificationSnapshot = (
  instrument?: unknown,
  fallbackInstrument?: unknown,
): SymbolSpecificationSnapshot => {
  const instObj = asRecord(instrument);
  const fallbackObj = asRecord(fallbackInstrument);
  if (!instObj && !fallbackObj) {
    return EMPTY_SPECIFICATION_SNAPSHOT;
  }

  const primaryKey: object = instObj ?? NO_SPEC_OBJECT_SENTINEL;
  const secondaryKey: object = fallbackObj ?? NO_SPEC_OBJECT_SENTINEL;
  let byFallback = snapshotCacheByInstrument.get(primaryKey);
  const cached = byFallback?.get(secondaryKey);
  if (cached) return cached;

  const built = buildUncachedSymbolSpecificationSnapshot(instrument, fallbackInstrument);
  if (!byFallback) {
    byFallback = new WeakMap();
    snapshotCacheByInstrument.set(primaryKey, byFallback);
  }
  byFallback.set(secondaryKey, built);
  return built;
};

const specNumberFormatterCache = new Map<number, Intl.NumberFormat>();
const specGroupedFormatterCache = new Map<string, Intl.NumberFormat>();
let cachedSpecDateFormatter: Intl.DateTimeFormat | null = null;

const getSpecNumberFormatter = (maximumFractionDigits: number): Intl.NumberFormat => {
  let formatter = specNumberFormatterCache.get(maximumFractionDigits);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      useGrouping: false,
      maximumFractionDigits,
    });
    specNumberFormatterCache.set(maximumFractionDigits, formatter);
  }
  return formatter;
};

const getSpecGroupedNumberFormatter = (
  minimumFractionDigits: number,
  maximumFractionDigits: number,
): Intl.NumberFormat => {
  const key = `${minimumFractionDigits}:${maximumFractionDigits}`;
  let formatter = specGroupedFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      useGrouping: true,
      minimumFractionDigits,
      maximumFractionDigits,
    });
    specGroupedFormatterCache.set(key, formatter);
  }
  return formatter;
};

const getSpecDateFormatter = (): Intl.DateTimeFormat => {
  if (!cachedSpecDateFormatter) {
    cachedSpecDateFormatter = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return cachedSpecDateFormatter;
};

// Formats a plain decimal number without thousands commas (used for lot steps,
// stop levels, and raw contract decimals).
export const formatSpecNumber = (value: number | null, maximumFractionDigits = 12): string | null =>
  value === null ? null : getSpecNumberFormatter(maximumFractionDigits).format(value);

// Formats a number with thousands commas and optional fixed decimals (used for
// large contract sizes and margin rate columns).
export const formatSpecGroupedNumber = (
  value: number | null,
  minimumFractionDigits = 0,
  maximumFractionDigits = 12,
): string | null =>
  value === null
    ? null
    : getSpecGroupedNumberFormatter(minimumFractionDigits, maximumFractionDigits).format(value);

// Formats a Unix timestamp (seconds or milliseconds) or ISO date string into a
// compact 24-hour date-time label (for example "Nov 19, 2026, 14:30").
export const formatSpecDate = (value: number | string | null): string | null => {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return value;
    value = parsed;
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;

  // Values above 1e12 are already milliseconds; smaller positive values are Unix seconds.
  const timestamp = numeric > 1_000_000_000_000 ? numeric : numeric * 1000;

  return getSpecDateFormatter().format(new Date(timestamp));
};

// Formats the symbol's Spread row (either "floating" for variable spreads, the
// fixed point count, or "fixed" when the broker specifies fixed without a number).
export const formatSpecSpread = (snapshot: SymbolSpecificationSnapshot): string | null => {
  const normalizedMode = snapshot.spreadMode?.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (
    snapshot.spreadFloating === true ||
    ['floating', 'variable', 'dynamic'].includes(normalizedMode ?? '')
  ) {
    return 'floating';
  }

  // Per broker-backend migration 603, `fixed_spread_points` is the authoritative MT5 spread setting
  // (`0` = floating spread, `> 0` = fixed spread in MT5 points; legacy `spread` defaults to 10).
  if (snapshot.fixedSpreadPoints !== null) {
    return snapshot.fixedSpreadPoints === 0
      ? 'floating'
      : formatSpecNumber(snapshot.fixedSpreadPoints);
  }

  if (snapshot.spread !== null) return formatSpecNumber(snapshot.spread);
  if (snapshot.spreadFloating === false || normalizedMode === 'fixed') return 'fixed';

  return snapshot.spreadMode;
};

// Formats contract size (units in 1.00 lot), appending the contract unit or
// base currency for Forex symbols (for example "100,000 EUR").
export const formatSpecContractSize = (snapshot: SymbolSpecificationSnapshot): string | null => {
  if (snapshot.contractSizeDisplay) return snapshot.contractSizeDisplay;
  if (snapshot.contractSize === null) return null;
  const formatted = formatSpecGroupedNumber(snapshot.contractSize) ?? '';
  const forexUnit = snapshot.calculationMode?.toLowerCase().startsWith('forex')
    ? snapshot.baseCurrency
    : null;

  const unit = snapshot.contractSizeUnit ?? forexUnit;

  return `${formatted}${unit ? ` ${unit}` : ''}`;
};

const PUBLIC_SPEC_VOLATILE_KEYS = [
  'bid',
  'ask',
  'last',
  'spread',
  'open',
  'high',
  'low',
  'close',
  'volume',
  'dailyChange',
  'daily_change',
  'time',
  'timestamp',
  'has_quote',
  'hasQuote',
] as const;

const publicSpecificationSourceCache = new WeakMap<object, Record<string, unknown>>();

// Strips volatile live quote fields (bid, ask, last, spread, OHLC, timestamps)
// from a cached catalog object so only static contract properties remain when
// used as a guest/fallback specification source. WeakMap-cached by source identity.
export const getPublicSpecificationSource = (instrument: unknown): unknown => {
  if (!instrument || typeof instrument !== 'object' || Array.isArray(instrument)) return instrument;
  const brokerSpec = (instrument as Record<string, unknown>).brokerSpecification;
  const source =
    brokerSpec && typeof brokerSpec === 'object' && !Array.isArray(brokerSpec)
      ? (brokerSpec as Record<string, unknown>)
      : (instrument as Record<string, unknown>);

  const cached = publicSpecificationSourceCache.get(source);
  if (cached) return cached;

  const specification = { ...source };
  for (let i = 0; i < PUBLIC_SPEC_VOLATILE_KEYS.length; i += 1) {
    delete specification[PUBLIC_SPEC_VOLATILE_KEYS[i]];
  }

  publicSpecificationSourceCache.set(source, specification);
  return specification;
};

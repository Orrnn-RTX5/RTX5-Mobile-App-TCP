// ============================================================================
// FILE: src/utils/accountMetrics.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file unwraps, validates, normalizes, and merges financial account
//   metrics (balance, credit, equity, used margin, free margin, margin level,
//   and floating P/L) received from REST responses and WebSocket snapshots.
//   It enforces strict monotonic ordering via 20-digit `publication_token`s,
//   guards against cross-broker or cross-login contamination, and detects
//   stale or invalid payloads.
//
//   HOW IT CONNECTS TO THE UI:
//   - `resolveTradeAccountMetrics` directly feeds the Trade screen summary
//     header (`TradeSummaryHeader`), History summary rows, and account cards,
//     returning `null` for any metric that is missing or stale so the UI hides
//     or blanks out unverified numbers instead of flashing fake zeros.
//   - Internal envelope unwrapping, token comparison, and snapshot merging
//     functions are pure state/data-layer logic that do not directly touch UI
//     elements.
// ============================================================================

import {
  readBackendNumber,
  resolveAccountCurrency,
  resolveAccountCurrencyDigits,
} from './accountCurrency';

// Nullable account metrics consumed by UI summary components (`null` means unavailable/hidden in UI).
export interface TradeAccountMetrics {
  balance: number | null;
  credit: number | null;
  equity: number | null;
  margin: number | null;
  freeMargin: number | null;
  marginLevel: number | null;
  floatingPnL: number | null;
  unrealizedPL: number | null;
}

// Normalized account metrics stored in query cache / state, pairing numeric values with `hasBackend*` availability flags.
export interface NormalizedAccountMetrics {
  balance: number;
  credit: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  floatingPnL: number;
  unrealizedPL: number;
  hasBackendBalance: boolean;
  hasBackendCredit: boolean;
  hasBackendEquity: boolean;
  hasBackendMargin: boolean;
  hasBackendFreeMargin: boolean;
  hasBackendFloatingPnL: boolean;
  hasBackendUnrealizedPL: boolean;
  hasBackendMarginLevel: boolean;
  currency?: string;
  currencyDigits: number | null;
  leverage?: number;
  publicationToken?: string;
  metricsStatus: 'ok' | 'unavailable';
  metricsUnavailableReason?: string;
  calculatedAt?: string | number;
  asOf?: string | number;
  sourceAsOf?: string | number;
  brokerId?: string;
  login?: string;
}

// Metadata keys on outer response envelopes that must be preserved when unwrapping nested metric objects.
const OUTER_METADATA_KEYS = [
  'publication_token',
  'publicationToken',
  'calculation_version',
  'calculationVersion',
  'margin_calculation_version',
  'marginCalculationVersion',
  'configuration_version',
  'configurationVersion',
  'status',
  'valid',
  'stale',
  'available',
  'reason',
  'metrics_available',
  'metricsAvailable',
  'calculated_at',
  'calculatedAt',
  'as_of',
  'asOf',
  'source_as_of',
  'sourceAsOf',
  'market_closed',
  'marketClosed',
  'market_status',
  'marketStatus',
  'broker_id',
  'brokerId',
  'account_login',
  'accountLogin',
  'account_id',
  'accountId',
  'account_number',
  'accountNumber',
  'login',
  'id',
  'currency',
  'currency_digits',
  'currencyDigits',
  'leverage',
  'name',
  'group',
] as const;

// Known wrapper property names under which backend endpoints or WebSocket messages nest account metrics.
const ENVELOPE_WRAPPER_KEYS = [
  'account_metrics',
  'accountMetrics',
  'metrics',
  'account',
  'summary',
  'data',
  'payload',
  'result',
] as const;

// Candidate backend field names for each financial metric in priority order.
const BALANCE_KEYS = ['balance_amount', 'balance', 'Balance'] as const;
const CREDIT_KEYS = ['credit_amount', 'credit', 'credit_bonus', 'bonus'] as const;
const EQUITY_KEYS = ['equity_amount', 'equity', 'Equity'] as const;
const MARGIN_KEYS = ['used_margin', 'margin_used', 'margin', 'marginUsed'] as const;

const FREE_MARGIN_KEYS = [
  'free_margin_amount',
  'freeMargin',
  'free_margin',
  'margin_free',
  'margin_available',
] as const;

const FLOATING_PNL_KEYS = [
  'floating_pnl',
  'floating',
  'profit',
  'unrealizedPL',
  'unrealized_pl',
  'unrealizedPnL',
] as const;

const MARGIN_LEVEL_KEYS = ['marginLevel', 'margin_level'] as const;

// Combined list of all metric field names used to detect whether an object already contains direct metric fields.
const ALL_METRIC_KEYS = [
  ...BALANCE_KEYS,
  ...CREDIT_KEYS,
  ...EQUITY_KEYS,
  ...MARGIN_KEYS,
  ...FREE_MARGIN_KEYS,
  ...FLOATING_PNL_KEYS,
  ...MARGIN_LEVEL_KEYS,
] as const;

// Backend status strings that indicate the account metrics snapshot is unhealthy or stale.
const UNAVAILABLE_STATUS_VALUES = new Set([
  'unavailable',
  'stale',
  'invalid',
  'error',
  'failed',
  'unhealthy',
  'disconnected',
  'timeout',
]);

// Type guard that checks whether a value is a non-null, non-array plain object.
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Safely parses a JSON-encoded object string, returning null if it is not a JSON object.
const tryParseJsonRecord = (value: unknown): Record<string, unknown> | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

// Checks whether a record directly defines at least one financial metric property.
const hasDirectMetricKeys = (record: Record<string, unknown>): boolean =>
  ALL_METRIC_KEYS.some((key) => key in record && record[key] !== undefined);

// Recursively unwraps up to 6 layers of envelope wrappers while preserving outer metadata keys.
export const extractAccountMetrics = (raw: unknown): Record<string, unknown> | null => {
  let current: unknown = raw;
  const preservedOuter: Record<string, unknown> = {};

  // Walk up to 6 nesting levels to handle wrapped REST/WS payloads (`{ data: { account_metrics: ... } }`).
  for (let depth = 0; depth < 6; depth += 1) {
    // If the current layer is a JSON string, parse it into an object first.
    if (typeof current === 'string') {
      const parsed = tryParseJsonRecord(current);
      if (!parsed) break;
      current = parsed;
    }

    // If the current layer is not a plain object, return any outer metadata collected so far or null.
    if (!isPlainRecord(current)) {
      return Object.keys(preservedOuter).length > 0 ? { ...preservedOuter } : null;
    }

    // Capture outer metadata fields (like `publication_token`, `broker_id`, `login`, `currency`) from the outermost layer that defines them.
    for (const key of OUTER_METADATA_KEYS) {
      if (current[key] !== undefined && current[key] !== null && preservedOuter[key] === undefined) {
        preservedOuter[key] = current[key];
      }
    }

    // Look for a nested wrapper object (or JSON string) under known envelope keys.
    let nextWrapper: unknown = undefined;
    for (const wrapperKey of ENVELOPE_WRAPPER_KEYS) {
      const candidate = current[wrapperKey];
      if (isPlainRecord(candidate)) {
        nextWrapper = candidate;
        break;
      }

      if (typeof candidate === 'string') {
        const parsedCandidate = tryParseJsonRecord(candidate);
        if (parsedCandidate) {
          nextWrapper = parsedCandidate;
          break;
        }
      }
    }

    // If a nested wrapper was found, descend into it (merging if the current level also has direct metric keys).
    if (nextWrapper !== undefined) {
      if (hasDirectMetricKeys(current)) {
        // Merge current metric keys with nested wrapper so neither is lost
        const unwrappedNext = isPlainRecord(nextWrapper) ? nextWrapper : {};
        current = { ...current, ...unwrappedNext };
      } else {
        current = nextWrapper;
      }

      continue;
    }

    // No further wrapper found; stop unwrapping.
    break;
  }

  // If the final unwrapped target is not a plain record, return preserved outer metadata or null.
  if (!isPlainRecord(current)) {
    return Object.keys(preservedOuter).length > 0 ? { ...preservedOuter } : null;
  }

  // Merge preserved outer metadata with the inner record, ensuring null/undefined inner fields don't clobber outer metadata.
  const merged: Record<string, unknown> = { ...preservedOuter, ...current };
  for (const key of OUTER_METADATA_KEYS) {
    if ((merged[key] === undefined || merged[key] === null) && preservedOuter[key] !== undefined) {
      merged[key] = preservedOuter[key];
    }
  }

  return merged;
};

// Reads the first valid numeric metric from `keys` and extracts optional currency/scale from money envelope objects.
const readFirstMetricValue = (
  record: Record<string, unknown>,
  keys: readonly string[],
): {
  value: number | undefined;
  moneyCurrency?: string;
  moneyScale?: number;
} => {
  for (const key of keys) {
    if (!(key in record)) continue;
    const rawVal = record[key];
    const num = readBackendNumber(rawVal);
    if (num !== undefined) {
      let moneyCurrency: string | undefined;
      let moneyScale: number | undefined;

      // If the metric was sent as a structured money object `{ amount, currency, scale/digits }`, extract its currency and scale.
      if (isPlainRecord(rawVal)) {
        if (typeof rawVal.currency === 'string' && rawVal.currency.trim()) {
          moneyCurrency = rawVal.currency.trim().toUpperCase();
        }

        const scaleNum = readBackendNumber(rawVal.scale ?? rawVal.digits ?? rawVal.currency_digits);
        if (scaleNum !== undefined && Number.isInteger(scaleNum) && scaleNum >= 0 && scaleNum <= 18) {
          moneyScale = scaleNum;
        }
      }

      return { value: num, moneyCurrency, moneyScale };
    }
  }

  return { value: undefined };
};

// Validates that a publication token is a non-zero 20-digit numeric string (contract v3 format).
export const isValidPublicationToken = (token: unknown): token is string => {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return /^[0-9]{20}$/.test(trimmed) && trimmed !== '00000000000000000000';
};

// Compares two 20-digit publication tokens lexicographically (>0 if incoming is newer, <0 if older, 0 if equal).
export const comparePublicationTokens = (incomingToken: string, currentToken: string): number =>
  incomingToken.trim().localeCompare(currentToken.trim());

// Parses a backend timestamp (seconds, milliseconds, or ISO string) into epoch milliseconds.
const parseBackendTimestampMs = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;

    // Values below 10^11 are Unix timestamps in seconds; convert them to milliseconds.
    return value < 1e11 ? value * 1000 : value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      if (numeric <= 0) return null;
      return numeric < 1e11 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(trimmed);

    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
};

// Returns true when the broker explicitly marks valuation metrics unavailable
// (`available: false`, e.g. `reason: "margin_unavailable"` per broker docs/NO-INVENTED-RATE.md)
// while ledger-settled `balance` and `credit` remain valid numeric fields.
export const isAccountValuationUnavailable = (raw: unknown): boolean => {
  const record = extractAccountMetrics(raw);
  if (!record) return false;
  return (
    record.available === false ||
    record.metrics_available === false ||
    record.metricsAvailable === false
  );
};

// Returns true when the entire account snapshot is structurally invalid, stale,
// malformed, future-dated, or expired (neither balance nor valuation can be trusted).
export const isAccountSnapshotStructurallyUnavailable = (
  raw: unknown,
  options?: { maxAgeMs?: number; nowMs?: number },
): boolean => {
  const record = extractAccountMetrics(raw);
  if (!record) return true;

  // Already normalized as unavailable without being a valuation-only unavailable snapshot.
  if (record.metricsStatus === 'unavailable' && !isAccountValuationUnavailable(record)) {
    return true;
  }

  // Explicit backend flags indicating invalid or stale metrics.
  if (record.valid === false || record.stale === true) {
    return true;
  }

  // Explicit unhealthy status strings (e.g. "stale", "disconnected", "timeout").
  const statusText = String(record.status ?? '').trim().toLowerCase();
  if (statusText && UNAVAILABLE_STATUS_VALUES.has(statusText)) {
    return true;
  }

  // If a publication token field is present and non-empty, it must be a valid 20-digit token.
  const rawToken = record.publication_token ?? record.publicationToken;
  if (rawToken !== undefined && rawToken !== null && rawToken !== '') {
    if (!isValidPublicationToken(rawToken)) {
      return true;
    }
  }

  // Validate timestamps against future skew (>30s ahead) and optional maximum age (`maxAgeMs`).
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? Number.POSITIVE_INFINITY;
  const timestampKeys = [
    'calculated_at',
    'as_of',
    'source_as_of',
    'calculatedAt',
    'asOf',
    'sourceAsOf',
  ] as const;

  for (const key of timestampKeys) {
    const tsVal = record[key];
    if (tsVal === undefined || tsVal === null || tsVal === '') continue;
    const parsedMs = parseBackendTimestampMs(tsVal);
    if (parsedMs === null) {
      return true;
    }

    // Reject timestamps grossly in the future (>30s ahead) while tolerating typical
    // mobile device clock drift (5-30s behind server UTC) so live metrics are never wiped.
    if (parsedMs > nowMs + 30_000) {
      return true;
    }

    // Reject timestamps older than the caller's `maxAgeMs` threshold.
    if (Number.isFinite(maxAgeMs) && maxAgeMs >= 0 && nowMs - parsedMs > maxAgeMs) {
      return true;
    }
  }

  return false;
};

// Determines whether an account metrics payload has unavailable valuation metrics
// (either whole-snapshot invalid/stale OR explicit broker `available: false`).
export const accountMetricsUnavailable = (
  raw: unknown,
  options?: { maxAgeMs?: number; nowMs?: number },
): boolean => isAccountSnapshotStructurallyUnavailable(raw, options) || isAccountValuationUnavailable(raw);

// Returns true if the payload carries an explicit `broker_id` that differs from `activeBrokerId`.
export const isOtherBrokerId = (
  raw: unknown,
  activeBrokerId: string | number | null | undefined,
): boolean => {
  if (activeBrokerId === null || activeBrokerId === undefined) return false;
  const expected = String(activeBrokerId).trim();
  if (!expected) return false;

  const record = extractAccountMetrics(raw) ?? (isPlainRecord(raw) ? raw : null);
  if (!record) return false;

  const candidate = record.broker_id ?? record.brokerId;
  if (candidate === null || candidate === undefined) return false;
  const actual = String(candidate).trim();
  if (!actual) return false;

  return actual !== expected;
};

// Returns true if the payload either omits a login identifier or matches `activeLogin`.
export const isBackendAccountForLogin = (
  raw: unknown,
  activeLogin: string | number | null | undefined,
): boolean => {
  if (activeLogin === null || activeLogin === undefined) return false;
  const expected = String(activeLogin).trim();
  if (!expected) return false;

  const record = extractAccountMetrics(raw) ?? (isPlainRecord(raw) ? raw : null);
  if (!record) return false;

  const candidate =
    record.login ??
    record.account_login ??
    record.accountLogin ??
    record.account_id ??
    record.accountId ??
    record.account_number ??
    record.accountNumber ??
    record.id;

  if (candidate === null || candidate === undefined || String(candidate).trim() === '') {
    return true;
  }

  return String(candidate).trim() === expected;
};

// Normalizes any raw backend account payload into a structured `NormalizedAccountMetrics` object.
export const normalizeAccountMetrics = (
  raw: unknown,
  options?: { maxAgeMs?: number; nowMs?: number },
): NormalizedAccountMetrics => {
  const record = extractAccountMetrics(raw) ?? {};

  // Extract each individual financial metric from its candidate keys.
  const balanceField = readFirstMetricValue(record, BALANCE_KEYS);
  const creditField = readFirstMetricValue(record, CREDIT_KEYS);
  const equityField = readFirstMetricValue(record, EQUITY_KEYS);
  const marginField = readFirstMetricValue(record, MARGIN_KEYS);
  const freeMarginField = readFirstMetricValue(record, FREE_MARGIN_KEYS);
  const floatingField = readFirstMetricValue(record, FLOATING_PNL_KEYS);
  const marginLevelField = readFirstMetricValue(record, MARGIN_LEVEL_KEYS);

  // Determine structural vs valuation-only unavailability.
  // When broker backend returns `available: false` (`reason: "margin_unavailable"`),
  // ledger-settled `balance` and `credit` stay valid while valuation fields are unavailable.
  const structurallyUnavailable = isAccountSnapshotStructurallyUnavailable(record, options);
  const valuationUnavailable = isAccountValuationUnavailable(record);
  const unavailable = structurallyUnavailable || valuationUnavailable;

  // Compute availability flags so the UI knows whether a 0 value is a real backend 0 or a missing field.
  const hasBackendBalance =
    !structurallyUnavailable && record.hasBackendBalance !== false && balanceField.value !== undefined;
  const hasBackendCredit =
    !structurallyUnavailable && record.hasBackendCredit !== false && creditField.value !== undefined;
  const hasBackendEquity =
    !unavailable && record.hasBackendEquity !== false && equityField.value !== undefined;
  const hasBackendMargin =
    !unavailable &&
    record.hasBackendMargin !== false &&
    marginField.value !== undefined &&
    marginField.value >= 0;

  const hasBackendFreeMargin =
    !unavailable && record.hasBackendFreeMargin !== false && freeMarginField.value !== undefined;
  const hasBackendFloatingPnL =
    !unavailable &&
    record.hasBackendFloatingPnL !== false &&
    record.hasBackendUnrealizedPL !== false &&
    floatingField.value !== undefined;

  const hasBackendUnrealizedPL = hasBackendFloatingPnL;
  const hasBackendMarginLevel =
    !unavailable && record.hasBackendMarginLevel !== false && marginLevelField.value !== undefined;

  const metricsUnavailableReason =
    typeof record.reason === 'string' && record.reason.trim()
      ? record.reason.trim()
      : undefined;

  // Fall back to currency/scale embedded inside money objects if top-level currency metadata is omitted.
  const inferredMoneyCurrency =
    balanceField.moneyCurrency ??
    equityField.moneyCurrency ??
    marginField.moneyCurrency ??
    freeMarginField.moneyCurrency ??
    floatingField.moneyCurrency ??
    creditField.moneyCurrency;

  const inferredMoneyScale =
    balanceField.moneyScale ??
    equityField.moneyScale ??
    marginField.moneyScale ??
    freeMarginField.moneyScale ??
    floatingField.moneyScale ??
    creditField.moneyScale;

  const explicitCurrency = resolveAccountCurrency(record);
  const currency = explicitCurrency || inferredMoneyCurrency || undefined;

  const currencyDigits = resolveAccountCurrencyDigits(
    {
      ...record,
      currency: currency ?? record.currency,
    },
    record.currency_digits ?? record.currencyDigits ?? inferredMoneyScale,
  );

  // Parse positive account leverage (e.g., 100 for 1:100).
  const rawLeverage = readBackendNumber(record.leverage);
  const leverage = rawLeverage !== undefined && rawLeverage > 0 ? rawLeverage : undefined;

  // Extract validated 20-digit publication token when present.
  const rawToken = record.publication_token ?? record.publicationToken;
  const publicationToken = isValidPublicationToken(rawToken) ? rawToken.trim() : undefined;

  // Extract normalized account login and broker ID strings.
  const rawLogin =
    record.login ??
    record.account_login ??
    record.accountLogin ??
    record.account_id ??
    record.accountId ??
    record.account_number ??
    record.accountNumber ??
    record.id;

  const login =
    rawLogin !== undefined && rawLogin !== null && String(rawLogin).trim() !== ''
      ? String(rawLogin).trim()
      : undefined;

  const rawBrokerId = record.broker_id ?? record.brokerId;
  const brokerId =
    rawBrokerId !== undefined && rawBrokerId !== null && String(rawBrokerId).trim() !== ''
      ? String(rawBrokerId).trim()
      : undefined;

  return {
    balance: hasBackendBalance ? balanceField.value! : 0,
    credit: hasBackendCredit ? creditField.value! : 0,
    equity: hasBackendEquity ? equityField.value! : 0,
    margin: hasBackendMargin ? marginField.value! : 0,
    freeMargin: hasBackendFreeMargin ? freeMarginField.value! : 0,
    marginLevel: hasBackendMarginLevel ? marginLevelField.value! : 0,
    floatingPnL: hasBackendFloatingPnL ? floatingField.value! : 0,
    unrealizedPL: hasBackendUnrealizedPL ? floatingField.value! : 0,
    hasBackendBalance,
    hasBackendCredit,
    hasBackendEquity,
    hasBackendMargin,
    hasBackendFreeMargin,
    hasBackendFloatingPnL,
    hasBackendUnrealizedPL,
    hasBackendMarginLevel,
    ...(currency ? { currency } : {}),
    currencyDigits,
    ...(leverage !== undefined ? { leverage } : {}),
    ...(publicationToken ? { publicationToken } : {}),
    metricsStatus: unavailable ? 'unavailable' : 'ok',
    ...(unavailable && metricsUnavailableReason ? { metricsUnavailableReason } : {}),
    ...(record.calculated_at !== undefined || record.calculatedAt !== undefined
      ? { calculatedAt: (record.calculated_at ?? record.calculatedAt) as string | number }
      : {}),
    ...(record.as_of !== undefined || record.asOf !== undefined
      ? { asOf: (record.as_of ?? record.asOf) as string | number }
      : {}),
    ...(record.source_as_of !== undefined || record.sourceAsOf !== undefined
      ? { sourceAsOf: (record.source_as_of ?? record.sourceAsOf) as string | number }
      : {}),
    ...(brokerId ? { brokerId } : {}),
    ...(login ? { login } : {}),
  };
};

// Merges an incoming account snapshot into the current snapshot while enforcing broker/login isolation and publication token ordering.
export const mergeAccountMetricsSnapshots = <T extends Record<string, any>>(
  current: T | null | undefined,
  incomingRaw: unknown,
  options?: {
    activeBrokerId?: string | number | null;
    activeLogin?: string | number | null;
    maxAgeMs?: number;
    nowMs?: number;
  },
): (T & NormalizedAccountMetrics) | null => {
  // Ignore null/undefined updates and keep the existing snapshot.
  if (incomingRaw === null || incomingRaw === undefined) {
    return (current as (T & NormalizedAccountMetrics) | null) ?? null;
  }

  // Reject snapshots belonging to a different broker.
  if (options?.activeBrokerId !== undefined && isOtherBrokerId(incomingRaw, options.activeBrokerId)) {
    return (current as (T & NormalizedAccountMetrics) | null) ?? null;
  }

  // Reject snapshots belonging to a different account login.
  if (
    options?.activeLogin !== undefined &&
    options.activeLogin !== null &&
    !isBackendAccountForLogin(incomingRaw, options.activeLogin)
  ) {
    return (current as (T & NormalizedAccountMetrics) | null) ?? null;
  }

  const incomingRecord = extractAccountMetrics(incomingRaw);
  const incomingNormalized = normalizeAccountMetrics(incomingRaw, {
    maxAgeMs: options?.maxAgeMs,
    nowMs: options?.nowMs,
  });

  // If there is no prior snapshot, adopt the incoming snapshot directly.
  if (!current) {
    return {
      ...(incomingRecord as unknown as T),
      ...incomingNormalized,
    };
  }

  const currentTokenRaw = current.publicationToken ?? current.publication_token;
  const currentToken = isValidPublicationToken(currentTokenRaw)
    ? currentTokenRaw.trim()
    : undefined;

  const incomingTokenRaw = incomingRecord?.publication_token ?? incomingRecord?.publicationToken;
  const incomingHasExplicitTokenField =
    incomingTokenRaw !== undefined && incomingTokenRaw !== null && incomingTokenRaw !== '';
  const incomingToken = isValidPublicationToken(incomingTokenRaw)
    ? incomingTokenRaw.trim()
    : undefined;

  // If incoming explicitly has an invalid/malformed token or explicit valid:false / stale:true,
  // transition metricsStatus to unavailable immediately.
  if (incomingNormalized.metricsStatus === 'unavailable' && incomingHasExplicitTokenField && !incomingToken) {
    return {
      ...current,
      ...incomingNormalized,
      currency: incomingNormalized.currency ?? current.currency,
      currencyDigits: incomingNormalized.currencyDigits ?? current.currencyDigits ?? null,
      leverage: incomingNormalized.leverage ?? current.leverage,
    };
  }

  if (currentToken) {
    if (!incomingHasExplicitTokenField) {
      // Untokenized response after a tokenized snapshot:
      // Do NOT overwrite any financial metric; only merge profile metadata if present.
      const mergedCurrency = incomingNormalized.currency || current.currency;
      const mergedDigits =
        incomingNormalized.currencyDigits !== null
          ? incomingNormalized.currencyDigits
          : (current.currencyDigits ?? resolveAccountCurrencyDigits(mergedCurrency));

      const mergedLeverage = incomingNormalized.leverage ?? current.leverage;

      return {
        ...current,
        ...(mergedCurrency ? { currency: mergedCurrency } : {}),
        currencyDigits: mergedDigits ?? null,
        ...(mergedLeverage !== undefined ? { leverage: mergedLeverage } : {}),
        ...(incomingRecord?.name && !current.name ? { name: incomingRecord.name } : {}),
        ...(incomingRecord?.group && !current.group ? { group: incomingRecord.group } : {}),
      } as T & NormalizedAccountMetrics;
    }

    if (incomingToken) {
      const cmp = comparePublicationTokens(incomingToken, currentToken);
      if (cmp < 0) {
        // Older publication_token: reject incoming snapshot completely.
        return current as T & NormalizedAccountMetrics;
      }

      if (cmp === 0) {
        // Identical publication_token: only fill in missing profile metadata.
        const mergedCurrency = current.currency || incomingNormalized.currency;
        const mergedDigits =
          current.currencyDigits !== null && current.currencyDigits !== undefined
            ? current.currencyDigits
            : incomingNormalized.currencyDigits;

        const mergedLeverage = current.leverage ?? incomingNormalized.leverage;

        return {
          ...current,
          ...(mergedCurrency ? { currency: mergedCurrency } : {}),
          currencyDigits: mergedDigits ?? null,
          ...(mergedLeverage !== undefined ? { leverage: mergedLeverage } : {}),
        } as T & NormalizedAccountMetrics;
      }
    }
  }

  // Incoming snapshot is newer (or current had no token): merge financial metrics and profile metadata.
  const mergedCurrency = incomingNormalized.currency || current.currency;
  const mergedDigits =
    incomingNormalized.currencyDigits !== null
      ? incomingNormalized.currencyDigits
      : (current.currencyDigits ?? resolveAccountCurrencyDigits(mergedCurrency));

  const mergedLeverage = incomingNormalized.leverage ?? current.leverage;

  return {
    ...current,
    ...(incomingRecord as unknown as Partial<T>),
    ...incomingNormalized,
    ...(mergedCurrency ? { currency: mergedCurrency } : {}),
    currencyDigits: mergedDigits ?? null,
    ...(mergedLeverage !== undefined ? { leverage: mergedLeverage } : {}),
    ...(incomingNormalized.publicationToken
      ? {
          publicationToken: incomingNormalized.publicationToken,
          publication_token: incomingNormalized.publicationToken,
        }
      : {}),
  };
};

// Resolves nullable account metrics for UI components (`null` when unavailable so the UI hides unverified values).
export const resolveTradeAccountMetrics = (
  account: unknown,
  options?: { maxAgeMs?: number; nowMs?: number },
): TradeAccountMetrics => {
  const maxAgeMs = options?.maxAgeMs ?? Number.POSITIVE_INFINITY;

  // If no account payload is present or the snapshot is structurally stale/invalid, return all nulls for the UI.
  if (!account || isAccountSnapshotStructurallyUnavailable(account, { maxAgeMs, nowMs: options?.nowMs })) {
    return {
      balance: null,
      credit: null,
      equity: null,
      margin: null,
      freeMargin: null,
      marginLevel: null,
      floatingPnL: null,
      unrealizedPL: null,
    };
  }

  // Normalize the account metrics and handle valuation-only unavailability (`available: false`):
  // preserve settled `balance` and `credit` while keeping valuation fields explicitly `null`.
  const normalized = normalizeAccountMetrics(account, { maxAgeMs, nowMs: options?.nowMs });
  if (normalized.metricsStatus === 'unavailable') {
    if (isAccountValuationUnavailable(account)) {
      return {
        balance: normalized.hasBackendBalance ? normalized.balance : null,
        credit: normalized.hasBackendCredit ? normalized.credit : null,
        equity: null,
        margin: null,
        freeMargin: null,
        marginLevel: null,
        floatingPnL: null,
        unrealizedPL: null,
      };
    }
    return {
      balance: null,
      credit: null,
      equity: null,
      margin: null,
      freeMargin: null,
      marginLevel: null,
      floatingPnL: null,
      unrealizedPL: null,
    };
  }

  // Return each metric value only when backed by an explicit backend field (`hasBackend*`), else `null`.
  return {
    balance: normalized.hasBackendBalance ? normalized.balance : null,
    credit: normalized.hasBackendCredit ? normalized.credit : null,
    equity: normalized.hasBackendEquity ? normalized.equity : null,
    margin: normalized.hasBackendMargin ? normalized.margin : null,
    freeMargin: normalized.hasBackendFreeMargin ? normalized.freeMargin : null,
    marginLevel: normalized.hasBackendMarginLevel ? normalized.marginLevel : null,
    floatingPnL: normalized.hasBackendFloatingPnL ? normalized.floatingPnL : null,
    unrealizedPL: normalized.hasBackendUnrealizedPL ? normalized.unrealizedPL : null,
  };
};

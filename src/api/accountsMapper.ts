// ============================================================================
// FILE: src/api/accountsMapper.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides the normalization helpers that convert raw backend account objects
//   (`TradingAccountRaw` from `GET /account/{login}`) into the camelCase
//   `TradingAccount` model used across the app:
//   - `resolveServerMetric`: Keeps the last known metric value and marks it
//     `stale: true` when the server omits a calculated metric (`equity`,
//     `used_margin`, `free_margin`, `margin_level`, `floating_pnl`).
//   - `formatMarginLevel`: Formats margin level percentages for display,
//     returning `'0%'` when margin level is 0, missing, or non-finite.
//   - `mapRawAccount`: Normalizes all numeric, string, currency precision,
//     publication token, and Demo/Real/Contest environment fields.
//
// IN THE UI:
//   - Formats the Margin Level percentage (`formatMarginLevel`) shown in the
//     Trade header summary card and Accounts screen.
//   - Supplies normalized `TradingAccount` properties (`login`, `name`,
//     `accountEnvironment`, `leverage`, `balance`, `equity`, `usedMargin`,
//     `freeMargin`, `floatingPnl`, `staleMetrics`) rendered on the Accounts
//     and Settings screens.
// ============================================================================

// Import account environment classification helpers and types
import {
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironment,
  type BackendAccountEnvironmentSource,
} from '../domain/accountType';

// Import backend number parser and currency decimal precision resolver
import { readBackendNumber, resolveAccountCurrencyDigits } from '../utils/accountCurrency';

// Import validator for monotonic server publication tokens
import { isValidPublicationToken } from '../utils/accountMetrics';

// Union type for backend numeric fields (numbers, numeric strings, or scaled money objects)
type NumericAccountField = number | string | { amount?: number | string | null; currency?: string; scale?: number } | null | undefined;

// Parses a single backend value into a finite number or undefined
function parseFiniteNumber(value: unknown): number | undefined {
  return readBackendNumber(value);
}

// Returns the first candidate value that parses as a finite number
function pickFiniteNumber(...values: unknown[]): number | undefined {
  // Iterate through candidate field values in priority order
  for (const value of values) {
    const parsed = parseFiniteNumber(value);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  return undefined;
}

// Parses a value into a finite number, falling back to `0` (or `fallback`) when absent
function toFiniteNumber(value: unknown, fallback = 0): number {
  return parseFiniteNumber(value) ?? fallback;
}

/**
 * Contract v3 (`GET /account/{login}`): `equity`, `used_margin`,
 * `free_margin`, `margin_level` and `floating_pnl` are present only when the
 * server calculation succeeds. A missing value keeps the last known value and
 * is reported as stale; it is never replaced with 0 or recomputed locally.
 */
export type ServerMetricResolution = Readonly<{ value: number; stale: boolean }>;

// Resolves a server-calculated metric, falling back to `previous` and marking `stale: true` if omitted
export function resolveServerMetric(
  parsed: number | undefined,
  previous: number | undefined,
): ServerMetricResolution {
  // When the server provided a valid finite number, return it as fresh (`stale: false`)
  if (parsed !== undefined) {
    return { value: parsed, stale: false };
  }

  // No earlier value exists on the first load: 0 is a placeholder only and is
  // flagged stale so the UI can show it as unavailable.
  return {
    value: typeof previous === 'number' && Number.isFinite(previous) ? previous : 0,
    stale: true,
  };
}

/** Show a backend margin percentage, with an explicit zero for missing values. */
export function formatMarginLevel(
  marginLevel: number | null | undefined,
  format: (value: number) => string = (value) => value.toFixed(2),
): string {
  // When no positions are open or margin level is missing/0, display '0%' in the UI
  if (typeof marginLevel !== 'number' || !Number.isFinite(marginLevel) || marginLevel === 0) {
    return '0%';
  }

  // Otherwise format the number (default 2 decimals) and append '%'
  return `${format(marginLevel)}%`;
}

/** Account metrics the server may omit when its calculation fails. */
export type TradingAccountServerMetric =
  | 'equity'
  | 'usedMargin'
  | 'freeMargin'
  | 'marginLevel'
  | 'floatingPnl';

/**
 * Single trading account as returned by `GET /account/{login}` (snake_case).
 * `GET /accounts` is not used: it returns 403 for traders (contract v3).
 */
export interface TradingAccountRaw {
  // Numeric or string account login ID
  login: NumericAccountField;

  // Optional account holder display name
  name?: string | null;

  // Primary broker group field
  group?: string | null;

  // PascalCase alias for group
  Group?: unknown;

  // Snake_case alias for account group
  account_group?: unknown;

  // CamelCase alias for account group
  accountGroup?: unknown;

  // Explicit snake_case account type (e.g., 'demo', 'real', 'contest')
  account_type?: unknown;

  // CamelCase alias for account type
  accountType?: unknown;

  // Generic type alias inspected by environment resolver
  type?: unknown;

  // Generic kind alias inspected by environment resolver
  kind?: unknown;

  // Snake_case kind alias
  account_kind?: unknown;

  // CamelCase kind alias
  accountKind?: unknown;

  // Mode alias inspected by environment resolver
  mode?: unknown;

  // Explicit boolean/string demo flag
  is_demo?: unknown;

  // CamelCase demo flag
  isDemo?: unknown;

  // Short demo flag
  demo?: unknown;

  // Explicit contest flag
  is_contest?: unknown;

  // CamelCase contest flag
  isContest?: unknown;

  // Short contest flag
  contest?: unknown;

  // Optional nested account object
  account?: unknown;

  // Optional nested user object
  user?: unknown;

  // 3-letter account currency code
  currency?: string | null;

  // Account leverage ratio
  leverage: NumericAccountField;

  // Settled account balance
  balance: NumericAccountField;

  // Broker credit / bonus
  credit: NumericAccountField;

  // Server-calculated live equity
  equity: NumericAccountField;

  // Legacy alias for used margin
  margin?: NumericAccountField;

  // Legacy snake_case alias for used margin
  margin_used?: NumericAccountField;

  // Canonical Contract v3 key for used margin
  used_margin?: NumericAccountField;

  // CamelCase alias for used margin
  marginUsed?: NumericAccountField;

  // Alternative camelCase alias for used margin
  usedMargin?: NumericAccountField;

  // Legacy alias for free margin
  margin_free?: NumericAccountField;

  // Canonical Contract v3 key for free margin
  free_margin?: NumericAccountField;

  // CamelCase alias for free margin
  freeMargin?: NumericAccountField;

  // Legacy snake_case alias for available margin
  margin_available?: NumericAccountField;

  // Legacy camelCase alias for available margin
  marginAvailable?: NumericAccountField;

  // Canonical Contract v3 key for margin level percentage
  margin_level?: NumericAccountField;

  // CamelCase alias for margin level percentage
  marginLevel?: NumericAccountField;

  // Short alias for floating P/L
  floating?: NumericAccountField;

  // Canonical Contract v3 key for floating P/L
  floating_pnl?: NumericAccountField;

  // Cumulative swap across open positions
  total_swap?: NumericAccountField;

  /** Not sent by contract v3; derive from the positions list length instead. */
  open_positions?: NumericAccountField;

  // Account status string (e.g., 'active')
  status?: string | null;

  // Account creation Unix timestamp
  created_at?: NumericAccountField;

  // Last update Unix timestamp
  updated_at?: NumericAccountField;

  // Explicit decimal precision for currency values
  currency_digits?: NumericAccountField;

  // CamelCase alias for currency decimal precision
  currencyDigits?: NumericAccountField;

  // Monotonic server publication token
  publication_token?: string | null;

  // CamelCase alias for publication token
  publicationToken?: string | null;
}

/**
 * Normalized trading account for UI consumption (camelCase).
 */
export interface TradingAccount {
  // Integer MT5 account login number
  login: number;

  // Display name (falls back to `Account <login>`)
  name: string;

  // Raw broker group string (or `''` when absent)
  group: string;

  // Resolved environment ('demo' | 'real' | 'contest' | 'unknown') for UI badges
  accountEnvironment: AccountEnvironment;

  // Which backend field proved the account environment
  accountEnvironmentSource: BackendAccountEnvironmentSource;

  // 3-letter currency code (defaults to 'USD')
  currency: string;

  // Decimal places for formatting currency amounts in the UI
  currencyDigits?: number | null;

  // Server publication token for ordering snapshots
  publicationToken?: string;

  // Account leverage (e.g., 500 for `1:500`)
  leverage: number;

  // Settled account balance
  balance: number;

  // Account credit
  credit: number;

  // Live account equity
  equity: number;

  // Margin currently used by open positions
  usedMargin: number;

  // Free margin available for new trades
  freeMargin: number;

  // Margin level percentage
  marginLevel: number;

  // Unrealized profit/loss across open positions
  floatingPnl: number;

  // Accumulated swap across open positions
  totalSwap: number;

  /**
   * Legacy `open_positions` when a server sends it, otherwise 0. Contract v3
   * does not send it: UIs must use the length of the positions list.
   */
  openPositions: number;

  // Account status string (defaults to 'active')
  status: string;

  // Unix timestamp when the account was created
  createdAt: number;

  // Unix timestamp when the account was last updated
  updatedAt: number;

  /**
   * Server metrics that were missing from this response. Their values are the
   * last known values (or a 0 placeholder when none exist yet).
   */
  staleMetrics: readonly TradingAccountServerMetric[];
}

/**
 * Maps a single raw API account (snake_case) to the UI-friendly shape (camelCase).
 */
export function mapRawAccount(
  raw: TradingAccountRaw,
  previous?: TradingAccount | null,
): TradingAccount {
  // Convert login to an integer (defaults to 0 when missing)
  const login = Math.trunc(toFiniteNumber(raw.login));

  // Classify whether the account is Demo, Real, Contest, or Unknown from backend fields
  const accountEnvironmentEvidence = resolveAccountEnvironment(raw, true);

  // Only reuse earlier values for the same account.
  const prior = previous && previous.login === login ? previous : undefined;

  // Resolve server equity or retain prior value as stale
  const equity = resolveServerMetric(pickFiniteNumber(raw.equity), prior?.equity);

  // `used_margin` is the contract key; older aliases remain fallbacks.
  const usedMargin = resolveServerMetric(pickFiniteNumber(
    raw.used_margin,
    raw.margin_used,
    raw.marginUsed,
    raw.usedMargin,
    raw.margin,
  ), prior?.usedMargin);

  // Resolve free margin from canonical or legacy keys, or retain prior value as stale
  const freeMargin = resolveServerMetric(pickFiniteNumber(
    raw.free_margin,
    raw.margin_free,
    raw.freeMargin,
    raw.margin_available,
    raw.marginAvailable,
  ), prior?.freeMargin);

  // Resolve margin level percentage, or retain prior value as stale
  const marginLevel = resolveServerMetric(
    pickFiniteNumber(raw.margin_level, raw.marginLevel),
    prior?.marginLevel,
  );

  // Resolve floating P/L, or retain prior value as stale
  const floatingPnl = resolveServerMetric(
    pickFiniteNumber(raw.floating_pnl, raw.floating),
    prior?.floatingPnl,
  );

  // Build the list of metrics that were missing from this response
  const staleMetrics = (
    [
      ['equity', equity],
      ['usedMargin', usedMargin],
      ['freeMargin', freeMargin],
      ['marginLevel', marginLevel],
      ['floatingPnl', floatingPnl],
    ] as const
  )
    .filter(([, metric]) => metric.stale)
    .map(([key]) => key);

  // Extract publication token from snake_case or camelCase
  const rawToken = raw.publication_token ?? raw.publicationToken;

  // Keep valid token or fall back to the prior token for the same account
  const publicationToken = isValidPublicationToken(rawToken) ? rawToken.trim() : prior?.publicationToken;

  // Construct and return the normalized TradingAccount object
  return {
    login,
    name: raw.name || `Account ${login}`,

    // Preserve the backend value. A missing group is unknown environment
    // evidence; fabricating "standard" would conflate lot type with Real.
    group: readRawAccountGroup(raw) ?? '',
    accountEnvironment: accountEnvironmentEvidence.accountType,
    accountEnvironmentSource: accountEnvironmentEvidence.source,
    currency: raw.currency || 'USD',
    currencyDigits: resolveAccountCurrencyDigits(raw, raw.currency_digits ?? raw.currencyDigits) ?? prior?.currencyDigits ?? null,
    ...(publicationToken ? { publicationToken } : {}),
    leverage: toFiniteNumber(raw.leverage),
    balance: toFiniteNumber(raw.balance),
    credit: toFiniteNumber(raw.credit),
    equity: equity.value,
    usedMargin: usedMargin.value,
    freeMargin: freeMargin.value,
    marginLevel: marginLevel.value,
    floatingPnl: floatingPnl.value,
    totalSwap: toFiniteNumber(raw.total_swap),
    openPositions: Math.trunc(toFiniteNumber(raw.open_positions)),
    status: raw.status || 'active',
    createdAt: toFiniteNumber(raw.created_at),
    updatedAt: toFiniteNumber(raw.updated_at),
    staleMetrics,
  };
}

// ============================================================================
// FILE: src/api/account.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Fetches, normalizes, and synchronizes the live trading account summary
//   (`GET /account/{login}` and `GET /account/{login}/metrics` in Contract v3).
//
//   1. `mapAccountSummaryApiResponse`: Converts the raw snake_case backend
//      account payload into a clean camelCase `AccountSummary` object. If the
//      backend omits a calculated metric (equity, used_margin, free_margin,
//      margin_level, or floating_pnl), it keeps the last known value for the
//      same account and records that metric name in `staleMetrics` instead of
//      recomputing it locally.
//   2. `getAccountSummary` & `getAccountSummaryWithMetrics`: Fetch the latest
//      account snapshot from the server, validate session ownership via
//      `commitApiJson`, map the response, and push the fresh values into both
//      `useLiveAccountState` and `useTradingState`.
//
// IN THE UI:
//   - Powers the Trade Tab header and expandable Account Summary Card (Balance,
//     Equity, Margin, Free Margin, Margin Level %, and Floating P/L).
//   - Powers the Settings / Accounts header card and Margin Calculator initial
//     equity/leverage defaults.
//   - Provides `staleMetrics` and `metricsStatus: 'unavailable'` so the UI can
//     dim or flag stale server metrics when the backend calculation is unavailable.
// ============================================================================

/**
 * Live Market Account Summary DTOs & Service (V2)
 *
 * `GET /account/{login}` (contract v3, 2026-09-24):
 *   {login, name, group, leverage, currency, balance, credit, status, created_at, updated_at,
 *    equity, used_margin, free_margin, margin_level, floating_pnl, total_swap}
 *
 * - The margin key is `used_margin`; older aliases remain fallbacks.
 * - `open_positions` / `pending_orders` are not sent. Use the lengths of the
 *   positions and pending-orders lists wherever a count is shown.
 * - `equity`, `used_margin`, `free_margin`, `margin_level` and `floating_pnl` are
 *   present only when the server calculation succeeds. When one is missing the
 *   last known value is kept and reported in `staleMetrics`.
 * - Show the backend margin level when available, otherwise 0% (see formatMarginLevel).
 *
 * High-frequency equivalents of this data are streamed on `metrics.<login>`.
 */

// Import session-guarded JSON commit helper to prevent cross-account cache writes
import { commitApiJson } from './apiClient';

// Import single-flight snapshot request helpers for `/account/{login}` and `/account/{login}/metrics`
import {
  fetchAccountSnapshotResponse,
  fetchAccountWithMetricsSnapshot,
} from './accountSnapshotRequests';

// Import margin level formatter and stale-metric resolver shared with the accounts mapper
import { formatMarginLevel, resolveServerMetric } from './accountsMapper';

// Import helper that extracts normalized live account metrics from raw socket/REST payloads
import { extractLiveAccountMetrics } from './ws/accountSocket.helpers';

// Import the high-frequency Zustand store that holds live account metrics for the Trade header
import { useLiveAccountState } from '../state/liveAccountState';

// Import the general trading Zustand store that holds account balance/margin state
import { useTradingState } from '../state/tradingState';

// Import currency number parser and decimal precision resolver
import { readBackendNumber, resolveAccountCurrencyDigits } from '../utils/accountCurrency';

// Import publication token and metrics availability guards
import {
  accountMetricsUnavailable,
  extractAccountMetrics,
  isValidPublicationToken,
} from '../utils/accountMetrics';

// Re-export `formatMarginLevel` so UI screens can format Margin Level % consistently
export { formatMarginLevel };

// Union type representing all numeric formats the backend might send (number, string, or money object)
type NumericAccountField =
  | number
  | string
  | { amount?: number | string | null; currency?: string; scale?: number }
  | null
  | undefined;

/** Raw API response from GET /account/{login} */
export interface AccountSummaryApiResponse {
  // Optional string account identifier sent by some gateways
  id?: string;

  // Numeric or string MT5 account login number
  login?: NumericAccountField;

  // Holder display name shown in the account header
  name?: string | null;

  // Broker account group string (e.g., `real\standard` or `demo\RTX5-Demo`)
  group?: string | null;

  // Settled cash balance in the account currency
  balance: NumericAccountField;

  // Broker credit / bonus amount included in equity
  credit?: NumericAccountField;

  // Server-calculated live account equity
  equity?: NumericAccountField;

  // Legacy alias for used margin
  margin?: NumericAccountField;

  // Legacy snake_case alias for used margin
  margin_used?: NumericAccountField;

  // Canonical Contract v3 key for used margin
  used_margin?: NumericAccountField;

  // Legacy camelCase alias for used margin
  marginUsed?: NumericAccountField;

  // Alternative camelCase alias for used margin
  usedMargin?: NumericAccountField;

  // Legacy snake_case alias for available/free margin
  margin_available?: NumericAccountField;

  // Legacy camelCase alias for available/free margin
  marginAvailable?: NumericAccountField;

  // Legacy MT5-style alias for free margin
  margin_free?: NumericAccountField;

  // Canonical Contract v3 key for free margin
  free_margin?: NumericAccountField;

  // CamelCase alias for free margin
  freeMargin?: NumericAccountField;

  // Canonical Contract v3 key for margin level percentage
  margin_level?: NumericAccountField;

  // CamelCase alias for margin level percentage
  marginLevel?: NumericAccountField;

  // Legacy alias for unrealized profit/loss
  unrealized_pnl?: NumericAccountField;
  unrealized_pl?: NumericAccountField;

  // Short alias for floating profit/loss
  floating?: NumericAccountField;

  // Canonical Contract v3 key for floating profit/loss across open positions
  floating_pnl?: NumericAccountField;

  // Cumulative swap across open positions
  total_swap?: NumericAccountField;

  // Optional realized profit/loss field
  realized_pl?: NumericAccountField;

  // Canonical 3-letter ISO currency code (e.g., 'USD', 'EUR')
  currency?: string | null;

  // Snake_case alias for account currency
  account_currency?: string | null;

  // CamelCase alias for account currency
  accountCurrency?: string | null;

  // Explicit decimal precision for formatting account money values
  currency_digits?: NumericAccountField;

  // CamelCase alias for currency decimal precision
  currencyDigits?: NumericAccountField;

  // Monotonic server publication token used to order REST vs. WebSocket updates
  publication_token?: string | null;

  // CamelCase alias for the publication token
  publicationToken?: string | null;

  // Account leverage ratio (e.g., 100 for 1:100)
  leverage?: NumericAccountField;
}

/** Server-calculated metrics that may be omitted when the calculation fails. */
export type AccountSummaryServerMetric =
  | 'equity'
  | 'margin'
  | 'freeMargin'
  | 'marginLevel'
  | 'profit';

/** Normalized account summary for UI consumption */
export interface AccountSummary {
  // Cash balance displayed in the Trade & Account summary rows
  balance: number;

  // Credit bonus displayed in the Account summary rows
  credit: number;

  /** Floating P/L (`floating_pnl`). */
  profit: number;

  // Live equity displayed in the Trade header and Account summary
  equity: number;

  /** Used margin (`used_margin`). */
  margin: number;

  // Free margin available to open new positions
  freeMargin: number;

  // Margin level percentage (shown as e.g. `87952.50%` or `0%` in the UI)
  marginLevel: number;

  // Total accumulated swap across open positions
  totalSwap: number;

  // Account leverage ratio (e.g., 100 means `1:100` in the UI badge)
  leverage: number;

  // 3-letter currency code used to format all money values in the UI
  currency: string;

  // Optional explicit number of decimal places for the account currency
  currencyDigits?: number | null;

  // Optional publication token for ordering concurrent REST and WebSocket snapshots
  publicationToken?: string;

  // Flag indicating whether server-side metric calculation is currently unavailable
  metricsStatus?: 'ok' | 'unavailable';

  // Optional account holder name for UI display
  name?: string;

  // Optional broker group string
  group?: string;

  /**
   * Metrics missing from the latest response. Their values are the last known
   * values (or a 0 placeholder when no earlier value exists) and are stale.
   */
  staleMetrics: readonly AccountSummaryServerMetric[];
}

// Parses an arbitrary backend value into a finite number or undefined
function parseFiniteNumber(value: unknown): number | undefined {
  // Delegate to the shared backend number parser (handles numbers, numeric strings, and money objects)
  return readBackendNumber(value);
}

// Returns the first candidate value that parses as a valid finite number
function pickFiniteNumber(...values: unknown[]): number | undefined {
  // Loop through each alias in priority order
  for (const value of values) {
    // Attempt to parse the current candidate
    const parsed = parseFiniteNumber(value);

    // Return immediately once a valid finite number is found
    if (parsed !== undefined) {
      return parsed;
    }
  }

  // Return undefined when none of the candidate fields had a valid number
  return undefined;
}

// Parses a backend value into a finite number, falling back to `0` (or custom fallback) when missing
function toFiniteNumber(value: unknown, fallback = 0): number {
  return parseFiniteNumber(value) ?? fallback;
}

// Trims a string field and returns undefined when blank or non-string
const cleanText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/**
 * Maps the raw API response (snake_case) to the UI-friendly interface (camelCase).
 *
 * @param previous - The last summary for the same account. Missing server
 *   metrics keep these values and are listed in `staleMetrics`.
 */
export function mapAccountSummaryApiResponse(
  raw: AccountSummaryApiResponse,
  previous?: AccountSummary | null,
): AccountSummary {
  // Parse settled balance, retaining the previous account balance if a partial `/metrics` payload omits `balance`.
  const parsedBalance = parseFiniteNumber(raw.balance);
  const balance =
    parsedBalance ??
    (previous && Number.isFinite(previous.balance) ? previous.balance : 0);

  // Parse credit amount, retaining the previous account credit if omitted.
  const parsedCredit = parseFiniteNumber(raw.credit);
  const credit =
    parsedCredit ??
    (previous && Number.isFinite(previous.credit) ? previous.credit : 0);

  // Resolve floating P/L from canonical `floating_pnl` or legacy aliases, keeping previous value if omitted
  const profit = resolveServerMetric(
    pickFiniteNumber(raw.floating_pnl, raw.unrealized_pnl, raw.unrealized_pl, raw.floating),
    previous?.profit,
  );

  // Resolve server-calculated equity, keeping previous value if omitted
  const equity = resolveServerMetric(pickFiniteNumber(raw.equity), previous?.equity);

  // Resolve used margin (`used_margin` first per Contract v3, then legacy aliases), keeping previous value if omitted
  const margin = resolveServerMetric(pickFiniteNumber(
    raw.used_margin,
    raw.margin_used,
    raw.marginUsed,
    raw.usedMargin,
    raw.margin,
  ), previous?.margin);

  // Resolve free margin (`free_margin` first, then legacy aliases), keeping previous value if omitted
  const freeMargin = resolveServerMetric(pickFiniteNumber(
    raw.free_margin,
    raw.margin_free,
    raw.freeMargin,
    raw.margin_available,
    raw.marginAvailable,
  ), previous?.freeMargin);

  // Resolve margin level percentage (`margin_level` or `marginLevel`), keeping previous value if omitted
  const marginLevel = resolveServerMetric(
    pickFiniteNumber(raw.margin_level, raw.marginLevel),
    previous?.marginLevel,
  );

  // Collect the names of any server metrics that were missing from this response and had to fall back
  const staleMetrics = (
    [
      ['equity', equity],
      ['margin', margin],
      ['freeMargin', freeMargin],
      ['marginLevel', marginLevel],
      ['profit', profit],
    ] as const
  )
    .filter(([, metric]) => metric.stale)
    .map(([key]) => key);

  // Normalize optional account holder name
  const name = cleanText(raw.name);

  // Normalize optional broker group string
  const group = cleanText(raw.group);

  // Resolve account currency code from primary or alias keys, defaulting to 'USD'
  const currency =
    cleanText(raw.currency) ||
    cleanText(raw.account_currency) ||
    cleanText(raw.accountCurrency) ||
    'USD';

  // Determine how many decimal digits to show for this currency in the UI
  const currencyDigits = resolveAccountCurrencyDigits(
    { ...raw, currency },
    raw.currency_digits ?? raw.currencyDigits,
  );

  // Read the raw publication token from snake_case or camelCase
  const rawToken = raw.publication_token ?? raw.publicationToken;

  // Keep a valid trimmed token, or preserve the previous token if the new response omitted it
  const publicationToken = isValidPublicationToken(rawToken)
    ? rawToken.trim()
    : previous?.publicationToken;

  // Check whether the backend flagged the metrics calculation as unavailable
  const unavailable = accountMetricsUnavailable(raw);

  // Return the normalized AccountSummary object consumed by React Query and UI components
  return {
    balance,
    credit,
    profit: profit.value,
    equity: equity.value,
    margin: margin.value,
    freeMargin: freeMargin.value,
    marginLevel: marginLevel.value,
    totalSwap: toFiniteNumber(raw.total_swap),
    leverage: toFiniteNumber(raw.leverage),
    currency,
    ...(currencyDigits !== null ? { currencyDigits } : {}),
    ...(publicationToken ? { publicationToken } : {}),
    ...(unavailable ? { metricsStatus: 'unavailable' as const } : {}),
    ...(name ? { name } : {}),
    ...(group ? { group } : {}),
    staleMetrics,
  };
}

// Investor (read-only) detection lives in a dependency-free module so auth and
// refresh code can use it; re-exported here for account-facing callers.
export { isInvestorReadOnlySession } from './investorSession';

// Tracks the last timestamp (in ms) when each login's summary was synced into live stores
const lastAccountSummarySyncAtByLogin = new Map<string, number>();

// Checks if the given login's summary was already synced within `maxAgeMs` (prevents redundant rapid polling)
export function hasRecentAccountSummarySync(login: string, maxAgeMs = 1_500): boolean {
  // Normalize login key
  const key = login.trim();

  // Look up the last sync time for this login
  const lastSyncAt = lastAccountSummarySyncAtByLogin.get(key);

  // Return true if synced recently within the threshold
  return typeof lastSyncAt === 'number' && Date.now() - lastSyncAt < maxAgeMs;
}

// Pushes the normalized REST summary into `useLiveAccountState` and `useTradingState` so the UI updates immediately
function syncLiveAccountStoresFromSummaryResponse(
  raw: unknown,
  accountLogin: string,
  summary: AccountSummary,
  forceAuthoritative = false,
): void {
  // Record the current timestamp as the latest sync time for this login
  lastAccountSummarySyncAtByLogin.set(accountLogin.trim(), Date.now());

  // Narrow raw payload to a record if it is a plain object
  const record = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;

  // Extract any live metric metadata (such as numeric login) from the raw payload
  const parsedMetrics = extractLiveAccountMetrics(raw) ?? {};

  // Resolve the numeric account login from parsed metrics, record.id, or the requested login string
  const login =
    parsedMetrics.login ??
    parseFiniteNumber(record?.id) ??
    parseFiniteNumber(accountLogin);

  // Convert `staleMetrics` into a Set so we only push fresh server metrics into the live stores
  const staleSet = new Set(summary.staleMetrics);

  // Only overwrite balance/credit in live stores when the payload actually carried them
  // (or when a non-zero settled value was preserved from previous), so `/metrics`-only
  // responses that omit `balance` can never zero out Balance, Equity, or Free Margin.
  const hasExplicitBalance =
    parseFiniteNumber(record?.balance) !== undefined ||
    parsedMetrics.balance !== undefined;
  const hasExplicitCredit =
    parseFiniteNumber(record?.credit) !== undefined ||
    parsedMetrics.credit !== undefined;

  // Build the payload for `useLiveAccountState` (omitting stale metrics so live WS values aren't overwritten by placeholders)
  const liveMetrics = {
    ...(login !== undefined ? { login } : {}),
    ...(hasExplicitBalance || summary.balance !== 0 ? { balance: summary.balance } : {}),
    ...(hasExplicitCredit || summary.credit !== 0 ? { credit: summary.credit } : {}),
    currency: summary.currency,
    ...(summary.currencyDigits !== undefined ? { currency_digits: summary.currencyDigits } : {}),
    ...(summary.publicationToken ? { publication_token: summary.publicationToken } : {}),
    ...(summary.metricsStatus === 'unavailable' ? { valid: false } : {}),
    ...(!staleSet.has('equity') ? { equity: summary.equity } : {}),
    ...(!staleSet.has('margin') ? { margin: summary.margin } : {}),
    ...(!staleSet.has('freeMargin') ? { margin_free: summary.freeMargin } : {}),
    ...(!staleSet.has('marginLevel') ? { margin_level: summary.marginLevel } : {}),
    ...(!staleSet.has('profit') ? { floating: summary.profit } : {}),
  };

  const runBatched = (fn: () => void): void => {
    try {
      // Lazy require keeps pure Node unit tests free of a React Native runtime dependency.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rn = require('react-native') as { unstable_batchedUpdates?: (cb: () => void) => void };
      if (typeof rn?.unstable_batchedUpdates === 'function') {
        rn.unstable_batchedUpdates(fn);
        return;
      }
    } catch {
      // Non-RN test environment fallback.
    }
    fn();
  };

  runBatched(() => {
    // Apply the snapshot to `useLiveAccountState` (respects publication token ordering unless force-synced post-close)
    useLiveAccountState.getState().applyMetricsSnapshot(liveMetrics, { forceAuthoritative });

    // Also synchronize the general `useTradingState` store for components reading from tradingState
    useTradingState.getState().setAccount({
      ...(hasExplicitBalance || summary.balance !== 0 ? { balance: summary.balance } : {}),
      ...(hasExplicitCredit || summary.credit !== 0 ? { credit: summary.credit } : {}),
      currency: summary.currency,
      ...(!staleSet.has('equity') ? { equity: summary.equity } : {}),
      ...(!staleSet.has('margin') ? { margin: summary.margin } : {}),
      ...(!staleSet.has('freeMargin') ? { freeMargin: summary.freeMargin } : {}),
      ...(!staleSet.has('marginLevel') ? { marginLevel: summary.marginLevel } : {}),
      ...(!staleSet.has('profit') ? { floating: summary.profit } : {}),
    });
  });
}

/**
 * Fetches the live account summary.
 *
 * GET /api/v2/account/{login}
 */
export async function getAccountSummary(
  login?: string,
  previous?: AccountSummary | null,
): Promise<AccountSummary> {
  // Trim the login string
  const accountLogin = login?.trim() ?? '';

  // Require a positive numeric login string (digits only, with at least one non-zero digit)
  if (!/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin)) {
    throw new Error('Login ID is required to fetch account summary');
  }

  // Share or start the single-flight `GET /account/{login}` request for the current session
  const response = await fetchAccountSnapshotResponse(accountLogin);

  // Surface non-2xx HTTP responses with the server's message
  if (!response.ok) {
    let errorMsg = 'Failed to fetch account summary';
    try {
      const errorData = response.data as Record<string, any>;
      errorMsg = errorData.message || errorData.error || errorMsg;
    } catch (e) {
      // Ignored
    }

    throw new Error(`API Error ${response.status}: ${errorMsg}`);
  }

  // Verify the session is still current before mapping and syncing live UI stores
  return commitApiJson(response, response.cacheNamespace, (raw) => {
    // Unwrap nested metric containers if present
    const unwrapped = extractAccountMetrics(raw) ?? raw;

    // Map raw fields to the normalized AccountSummary shape
    const summary = mapAccountSummaryApiResponse(unwrapped as AccountSummaryApiResponse, previous);

    // Sync fresh values into the live Zustand stores for immediate UI rendering
    syncLiveAccountStoresFromSummaryResponse(unwrapped, accountLogin, summary);

    return summary;
  });
}

/**
 * Fetches and merges both GET /api/v2/account/{login} and GET /api/v2/account/{login}/metrics
 * in parallel using the Publication Token Guard.
 */
export async function getAccountSummaryWithMetrics(
  login?: string,
  previous?: AccountSummary | null,
  options?: { forceAuthoritative?: boolean; bypassInFlight?: boolean },
): Promise<AccountSummary> {
  // Trim the login string
  const accountLogin = login?.trim() ?? '';

  // Validate that the login ID is a non-zero numeric string
  if (!/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin)) {
    throw new Error('Login ID is required to fetch account summary');
  }

  // Fetch both `/account/{login}` and `/account/{login}/metrics` in parallel and merge by publication token
  const response = await fetchAccountWithMetricsSnapshot(accountLogin, {
    bypassInFlight: options?.bypassInFlight,
  });

  // Surface non-2xx HTTP errors when both endpoints failed
  if (!response.ok) {
    let errorMsg = 'Failed to fetch account summary';
    try {
      const errorData = response.data as Record<string, any>;
      errorMsg = errorData.message || errorData.error || errorMsg;
    } catch (e) {
      // Ignored
    }

    throw new Error(`API Error ${response.status}: ${errorMsg}`);
  }

  // Verify session ownership, map the merged snapshot, and sync live UI stores
  return commitApiJson(response, response.cacheNamespace, (raw) => {
    // Unwrap nested metrics envelope if present
    const unwrapped = extractAccountMetrics(raw) ?? raw;

    // Map raw payload into `AccountSummary`
    const summary = mapAccountSummaryApiResponse(unwrapped as AccountSummaryApiResponse, previous);

    // Push fresh values into `useLiveAccountState` and `useTradingState`
    syncLiveAccountStoresFromSummaryResponse(unwrapped, accountLogin, summary, options?.forceAuthoritative === true);

    return summary;
  });
}

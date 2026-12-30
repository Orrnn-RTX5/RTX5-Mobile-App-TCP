// ============================================================================
// FILE: src/state/liveAccountState.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Global Zustand store (`useLiveAccountState`) holding real-time financial
//   metrics (`balance`, `credit`, `equity`, `margin`, `margin_free`,
//   `margin_level`, `floating`), account profile metadata (`currency`,
//   `currency_digits`, `leverage`), and per-metric readiness/staleness flags:
//     1. Enforces Contract v3 publication-token monotonicity (`publication_token`)
//        so older or untokenized REST/WS payloads can never overwrite newer
//        financial metrics.
//     2. Tracks per-field readiness (`metricFlags`) and overall readiness
//        (`hasMetrics`) so zero-initialized defaults before the first payload
//        are distinguished from a genuine `0.00` account balance.
//     3. Tracks per-field staleness (`staleMetricFlags`) on full snapshots
//        (`applyMetricsSnapshot`): if the server omits a calculated metric
//        (`equity`, `margin`, `margin_free`, `margin_level`, `floating`), the
//        store preserves its last known value and marks that field stale.
//     4. Preserves object and flag reference identity when an incoming heartbeat
//        carries identical values so subscribed components do not re-render.
//
// WHAT THIS DOES IN THE UI:
//   - Directly powers the live Balance, Equity, Margin, Free Margin, Margin
//     Level %, and Floating PnL rows on the Trade screen (`TradeScreen`),
//     History summary header, Settings / Accounts cards, and Order Ticket
//     margin checks, including visual stale/unavailable indicators when
//     `staleMetricFlags` or `metricsStatus === 'unavailable'` is active.
// ============================================================================


// Zustand store factory.
import { create } from 'zustand';

// Coalesce React subscriber notifications during rapid market-order bursts.
import {
  installBurstCoalescedSubscribe,
  type BurstCoalescedSubscribeController,
} from './storeBurstCoalescer';

// Publication-token ordering and explicit metrics-unavailable helpers.
import {
  comparePublicationTokens,
  isAccountSnapshotStructurallyUnavailable,
  isAccountValuationUnavailable,
  isValidPublicationToken,
  parseBackendTimestampMs,
} from '../utils/accountMetrics';
import { resolveAccountCurrencyDigits } from '../utils/accountCurrency';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../market/quotePolicy';

/**
 * Represents the live financial metrics for the currently active trading account.
 * These values are typically pushed in real-time via WebSocket.
 */
export type LiveAccountData = {
  /** The unique numeric MT5 login ID for the account */
  login: number;

  /** The settled cash balance of the account */
  // UI: Rendered as "Balance" in the Trade and History account headers.
  balance: number;

  /** Optional credit/bonus balance */
  // UI: Rendered as "Credit" when non-zero in the account summary header.
  credit?: number;

  /** Optional aggregate swap/storage across open positions (when reported separately from `floating`) */
  total_swap?: number;

  /** The current equity (balance + floating PnL) */
  // UI: Rendered as "Equity" in the Trade screen header and account cards.
  equity: number;

  /** The amount of margin currently tied up in open positions */
  // UI: Rendered as "Margin" in the Trade screen summary rows.
  margin: number;

  /** The available margin that can be used to open new positions */
  // UI: Rendered as "Free Margin" in the Trade screen and Order Ticket.
  margin_free: number;

  /** The margin level percentage (equity / margin * 100) */
  // UI: Rendered as "Margin Level (%)" in the Trade screen summary rows.
  margin_level: number;

  /** The current aggregate unrealized profit/loss from all open positions */
  // UI: Rendered as the colored header Floating PnL number at the top of the Trade screen.
  floating: number;

  /** Optional profile & provenance metadata */
  // UI: Account deposit currency code (e.g., `'USD'`, `'EUR'`) used to format monetary amounts.
  currency?: string;

  // UI: Decimal precision for formatting `currency` amounts (e.g., `2`).
  currency_digits?: number | null;

  // UI: Account leverage ratio (e.g., `100` for `1:100`) shown on account badges.
  leverage?: number;

  // Monotonic server publication token used to reject out-of-order updates.
  publication_token?: string;

  // UI: `'unavailable'` when the backend explicitly reports account metrics cannot be calculated.
  metricsStatus?: 'ok' | 'unavailable';

  // Optional backend validity flag.
  valid?: boolean;

  // Optional backend staleness flag.
  stale?: boolean;

  // Optional broker valuation-availability flag (`false` when margin/FX valuation
  // is temporarily unavailable while settled balance/credit remain valid).
  available?: boolean;

  // Optional broker reason code (e.g., `"margin_unavailable"`).
  reason?: string;

  // Optional backend status string.
  status?: string;

  // Optional timestamp when the server calculated the metrics.
  calculated_at?: string | number;

  // Optional snapshot timestamp alias.
  as_of?: string | number;

  // Optional upstream source timestamp alias.
  source_as_of?: string | number;

  // Optional broker identifier attached to the payload.
  broker_id?: string;
};

// Union of the 6 core financial metric keys tracked for readiness and staleness.
export type LiveAccountMetricKey =
  | 'balance'
  | 'equity'
  | 'margin'
  | 'margin_free'
  | 'margin_level'
  | 'floating';

// Per-metric boolean map used for both `metricFlags` (readiness) and `staleMetricFlags` (staleness).
export type LiveAccountMetricFlags = Record<LiveAccountMetricKey, boolean>;

/**
 * Metrics the server calculates and may omit when that calculation fails
 * (contract v3: `equity`, `used_margin`, `free_margin`, `margin_level`,
 * `floating_pnl`). A missing value keeps the last known value and is flagged
 * stale instead of being replaced with 0 or recomputed.
 */
export const SERVER_CALCULATED_LIVE_METRICS = [
  'equity',
  'margin',
  'margin_free',
  'margin_level',
  'floating',
] as const;

// Union of the 5 server-calculated financial metric keys.
export type ServerCalculatedLiveMetric = (typeof SERVER_CALCULATED_LIVE_METRICS)[number];

/**
 * Zustand store interface for managing live account metrics.
 */
type LiveAccountState = LiveAccountData & {
  /**
   * True once at least one financial metric has arrived for the current login.
   * A known login alone is not enough because the numeric defaults are all zero.
   */
  // UI: Controls whether the Trade screen renders live numbers or loading placeholders.
  hasMetrics: boolean;

  /**
   * Tracks which individual financial metrics have arrived for the current login.
   */
  // UI: Allows individual metric rows to show `--` until that specific metric has been received.
  metricFlags: LiveAccountMetricFlags;

  /**
   * Metrics whose latest account snapshot omitted them. The stored value is the
   * last known one. Cleared per metric when a fresh value arrives.
   */
  // UI: Marks individual metric rows as stale when omitted from the latest server snapshot.
  staleMetricFlags: LiveAccountMetricFlags;

  /**
   * Updates one or more properties of the live account state.
   * @param data - Partial metrics to merge into current state
   */
  updateMetrics: (data: LiveAccountDataInput) => void;

  /**
   * Applies a full account snapshot (REST `GET /account/{login}` or a
   * `metrics_update` frame): present metrics are updated, and server-calculated
   * metrics that are missing keep their last value and are marked stale.
   */
  applyMetricsSnapshot: (
    data: LiveAccountDataInput,
    options?: { forceAuthoritative?: boolean },
  ) => void;

  /**
   * Immediately reflects realized P/L, freed margin, and remaining floating P/L
   * from an optimistic or broker-confirmed position close into Balance, Equity,
   * Margin, Free Margin, Margin Level, and Floating P/L at 0ms without waiting
   * for a poll or burst coalescing window.
   */
  applyOptimisticCloseBalanceDelta: (
    delta: number,
    options?: {
      remainingOpenPositions?: number;
      fallbackBalance?: number;
      fallbackCredit?: number;
      freedMargin?: number;
      remainingFloating?: number;
      remainingEquityFloating?: number;
      remainingTotalSwap?: number;
      ticketIds?: readonly (string | number)[];
    },
  ) => void;

  /**
   * Immediately flushes any pending burst-coalesced notification to all store
   * subscribers so critical user actions paint on frame 0.
   */
  flushNow: () => void;

  /**
   * Resets the account metrics to their default (zero) state.
   */
  resetMetrics: () => void;
};

const readPositiveEnvMs = (name: string, fallback: number): number => {
  try {
    const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Number(raw.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
    }
  } catch {
    // Ignore env access errors in restricted runtimes.
  }
  return fallback;
};

// TTL for shielding optimistic close metrics from stale WS/REST payloads (env-overridable).
const OPTIMISTIC_CLOSE_SHIELD_TTL_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_OPTIMISTIC_CLOSE_SHIELD_TTL_MS',
  10_000,
);

// If no tokenized WebSocket metrics frame arrives within the shared market-data stale window
// (e.g. WS disconnected), allow untokenized REST snapshots (`GET /account/{login}`, which
// never emit `publication_token`) to refresh live financial metrics.
const TOKENIZED_STREAM_FALLBACK_STALE_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_TOKENIZED_STREAM_FALLBACK_STALE_MS',
  MARKET_QUOTE_STALE_AFTER_MS,
);
let lastTokenizedMetricUpdateAtMs = 0;
let lastServerMetricsTimestampMs = 0;
let consecutiveLowerPublicationTokenCount = 0;

type OptimisticCloseShieldEntry = {
  registeredAtMs: number;
  expiresAt: number;
  confirmed: boolean;
  expectedFlat: boolean;
  preCloseToken?: string;
};

const readIncomingMetricsServerTimestampMs = (
  data: Partial<LiveAccountData>,
): number | null => {
  for (const field of [data.calculated_at, data.as_of, data.source_as_of]) {
    if (field === undefined || field === null || field === '') continue;
    const parsed = parseBackendTimestampMs(field);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
};

// Map of optimistically closing ticket IDs -> shield state & expiration epoch ms.
const pendingOptimisticCloses = new Map<string, OptimisticCloseShieldEntry>();

// Lazily prunes expired entries and returns true if any optimistic-close shield is still active.
export function hasActiveOptimisticCloseShield(now = Date.now()): boolean {
  if (pendingOptimisticCloses.size === 0) return false;
  let active = false;
  for (const [ticketId, entry] of pendingOptimisticCloses) {
    if (entry.expiresAt <= now) {
      pendingOptimisticCloses.delete(ticketId);
    } else {
      active = true;
    }
  }

  return active;
}

// Registers ticket IDs under the optimistic-close shield for `ttlMs` (default 10s).
export function registerOptimisticCloseShield(
  ticketIds: readonly (string | number)[] | undefined,
  ttlMs = OPTIMISTIC_CLOSE_SHIELD_TTL_MS,
): void {
  if (!ticketIds || ticketIds.length === 0) return;
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const currentTokenRaw = getLiveAccountStateRef?.()?.publication_token;
  const preCloseToken = isValidPublicationToken(currentTokenRaw) ? currentTokenRaw : undefined;
  for (const ticketId of ticketIds) {
    const normalized = String(ticketId ?? '').trim();
    if (normalized) {
      const existing = pendingOptimisticCloses.get(normalized);
      pendingOptimisticCloses.set(normalized, {
        registeredAtMs: existing?.registeredAtMs ?? now,
        expiresAt,
        confirmed: existing?.confirmed ?? false,
        expectedFlat: existing?.expectedFlat ?? false,
        preCloseToken: existing?.preCloseToken ?? preCloseToken,
      });
    }
  }
}

// Marks shielded ticket IDs as broker-confirmed so an immediately following tokenized post-close
// WS `metrics_update` can clear the shield and commit exact server figures without waiting for REST.
export function markOptimisticCloseConfirmed(
  ticketIds: readonly (string | number)[] | undefined,
  options?: Readonly<{ expectedFlat?: boolean }>,
): void {
  if (!ticketIds || ticketIds.length === 0) return;
  const now = Date.now();
  const currentTokenRaw = getLiveAccountStateRef?.()?.publication_token;
  const preCloseToken = isValidPublicationToken(currentTokenRaw) ? currentTokenRaw : undefined;
  for (const ticketId of ticketIds) {
    const normalized = String(ticketId ?? '').trim();
    if (!normalized) continue;
    const existing = pendingOptimisticCloses.get(normalized);
    if (existing && existing.expiresAt > now) {
      pendingOptimisticCloses.set(normalized, {
        ...existing,
        confirmed: true,
        expectedFlat: options?.expectedFlat ?? existing.expectedFlat,
      });
    } else {
      pendingOptimisticCloses.set(normalized, {
        registeredAtMs: now,
        expiresAt: now + OPTIMISTIC_CLOSE_SHIELD_TTL_MS,
        confirmed: true,
        expectedFlat: Boolean(options?.expectedFlat),
        preCloseToken,
      });
    }
  }
}

// Returns true when every active shielded close is broker-confirmed and `data` is a newer
// tokenized WS metrics snapshot OR carries a strictly newer server timestamp consistent
// with the post-close state.
function canPostCloseTokenizedMetricsClearShield(
  state: LiveAccountState,
  data: Partial<LiveAccountData>,
): boolean {
  if (pendingOptimisticCloses.size === 0) return false;
  const incomingToken = isValidPublicationToken(data.publication_token) ? data.publication_token : undefined;
  const incomingServerTs = readIncomingMetricsServerTimestampMs(data);

  const stateToken = isValidPublicationToken(state.publication_token) ? state.publication_token : undefined;
  const hasNewerToken =
    incomingToken !== undefined &&
    (!stateToken || comparePublicationTokens(incomingToken, stateToken) > 0);

  let expectsFlat = false;
  let allShieldsConfirmed = true;
  let allShieldsOlderThanServerTs = incomingServerTs !== null;
  let allPreCloseTokensOlder = incomingToken !== undefined;

  for (const entry of pendingOptimisticCloses.values()) {
    if (!entry.confirmed) {
      allShieldsConfirmed = false;
    }
    if (entry.preCloseToken && incomingToken) {
      if (comparePublicationTokens(incomingToken, entry.preCloseToken) <= 0) {
        allPreCloseTokensOlder = false;
      }
    }
    if (incomingServerTs !== null && incomingServerTs <= entry.registeredAtMs) {
      allShieldsOlderThanServerTs = false;
    }
    if (entry.expectedFlat) {
      expectsFlat = true;
    }
  }

  // Allow clearing when:
  // 1. Every shield is confirmed AND a strictly newer publication_token arrived, OR
  // 2. An authoritative server timestamp (`calculated_at` / `as_of`) is strictly newer
  //    than when the close shield was registered (even if backend restarted or omitted token).
  const clearedByToken = allShieldsConfirmed && hasNewerToken && allPreCloseTokensOlder;
  const clearedByNewerServerTimestamp = allShieldsOlderThanServerTs;
  if (!clearedByToken && !clearedByNewerServerTimestamp) {
    return false;
  }

  // When flat (zero open positions), reject any pre-close tick-reprice frame that still carries
  // non-zero margin or non-zero floating P/L even if its publication_token incremented just before close.
  if (expectsFlat) {
    const flatFloatingEpsilon = halfUnitForDigits(resolveStateMoneyDigits(state));
    if (typeof data.margin === 'number' && Number.isFinite(data.margin) && data.margin > 0) {
      return false;
    }
    if (
      typeof data.floating === 'number' &&
      Number.isFinite(data.floating) &&
      Math.abs(data.floating) >= flatFloatingEpsilon
    ) {
      return false;
    }
  }

  return true;
}

// Removes specific ticket IDs from the optimistic-close shield (e.g. on close rollback or authoritative settle).
export function clearOptimisticCloseShield(ticketIds: readonly (string | number)[]): void {
  for (const ticketId of ticketIds) {
    const normalized = String(ticketId ?? '').trim();
    if (normalized) {
      pendingOptimisticCloses.delete(normalized);
    }
  }
}

// Clears all optimistic-close shields (e.g. on authoritative post-close sync, login switch, or reset).
export function clearAllOptimisticCloseShields(): void {
  pendingOptimisticCloses.clear();
}

type LiveAccountSubscriber = (state: LiveAccountState, prevState: LiveAccountState) => void;
const liveAccountSubscribers = new Set<LiveAccountSubscriber>();
let lastNotifiedLiveAccountState: LiveAccountState | null = null;
let liveAccountBurstCoalescer: BurstCoalescedSubscribeController | null = null;
let getLiveAccountStateRef: (() => LiveAccountState) | null = null;

function installFlushableLiveAccountSubscribe(api: {
  getState: () => LiveAccountState;
  subscribe: (listener: LiveAccountSubscriber) => () => void;
}): void {
  getLiveAccountStateRef = api.getState;
  liveAccountBurstCoalescer = installBurstCoalescedSubscribe(api);
  const coalescedSubscribe = api.subscribe;
  api.subscribe = (listener) => {
    if (liveAccountSubscribers.size === 0) {
      lastNotifiedLiveAccountState = api.getState();
    }

    const trackedListener: LiveAccountSubscriber = (state, prevState) => {
      lastNotifiedLiveAccountState = state;
      listener(state, prevState);
    };

    liveAccountSubscribers.add(trackedListener);
    const unsubscribe = coalescedSubscribe(trackedListener);

    return () => {
      liveAccountSubscribers.delete(trackedListener);
      unsubscribe();
    };
  };
}

export function flushLiveAccountStateNow(): void {
  liveAccountBurstCoalescer?.reset();
  const currentState = getLiveAccountStateRef?.();
  if (!currentState) return;
  const prevState = lastNotifiedLiveAccountState ?? currentState;
  if (Object.is(currentState, prevState)) return;
  lastNotifiedLiveAccountState = currentState;
  for (const listener of [...liveAccountSubscribers]) {
    listener(currentState, prevState);
  }
}

function resolveStateMoneyDigits(
  state: Pick<LiveAccountData, 'currency' | 'currency_digits'>,
): number {
  return resolveAccountCurrencyDigits(state, state.currency_digits) ?? 2;
}

function roundAccountMetric(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function halfUnitForDigits(digits: number): number {
  return 0.5 / Math.pow(10, digits);
}

// Default zeroed numeric state before any account metrics arrive.
const initialState: LiveAccountData = {
  login: 0,
  balance: 0,
  credit: undefined,
  total_swap: undefined,
  equity: 0,
  margin: 0,
  margin_free: 0,
  margin_level: 0,
  floating: 0,
  currency: undefined,
  currency_digits: undefined,
  leverage: undefined,
  publication_token: undefined,
  metricsStatus: undefined,
};

type LiveAccountDataInput = Partial<LiveAccountData> & {
  totalSwap?: number;
};

function readIncomingTotalSwap(data: LiveAccountDataInput): number | undefined {
  const raw = data.total_swap ?? data.totalSwap;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

// Array of all 6 financial metric keys iterated during flag updates.
const financialMetricKeys: LiveAccountMetricKey[] = [
  'balance',
  'equity',
  'margin',
  'margin_free',
  'margin_level',
  'floating',
];

// Initial all-false flag map shared by `metricFlags` and `staleMetricFlags`.
const initialMetricFlags: LiveAccountMetricFlags = {
  balance: false,
  equity: false,
  margin: false,
  margin_free: false,
  margin_level: false,
  floating: false,
};

// Updates `currentFlags` to mark present financial keys as `true` (preserving reference identity when unchanged).
function buildMetricFlags(
  data: Partial<LiveAccountData>,
  currentFlags: LiveAccountMetricFlags,
): LiveAccountMetricFlags {
  let nextFlags = currentFlags;

  for (const key of financialMetricKeys) {
    if (key in data && data[key] !== undefined) {
      // Negative margin is an invalid sentinel; mark `margin` as not ready (`false`).
      if (key === 'margin' && typeof data.margin === 'number' && data.margin < 0) {
        if (nextFlags[key]) {
          if (nextFlags === currentFlags) nextFlags = { ...currentFlags };
          nextFlags[key] = false;
        }

        continue;
      }

      // Copy-on-write when transitioning a flag from `false` to `true`.
      if (!nextFlags[key]) {
        if (nextFlags === currentFlags) nextFlags = { ...currentFlags };
        nextFlags[key] = true;
      }
    }
  }

  return nextFlags;
}

// Clears `staleMetricFlags` (`false`) for any financial key present in `data` (preserving reference identity when unchanged).
function clearStaleFlags(
  data: Partial<LiveAccountData>,
  currentFlags: LiveAccountMetricFlags,
): LiveAccountMetricFlags {
  let nextFlags = currentFlags;
  for (const key of financialMetricKeys) {
    if (key in data && data[key] !== undefined && nextFlags[key]) {
      if (nextFlags === currentFlags) nextFlags = { ...currentFlags };
      nextFlags[key] = false;
    }
  }

  return nextFlags;
}

// Returns `true` if at least one financial metric flag in `flags` is `true`.
function hasAnyMetric(flags: LiveAccountMetricFlags): boolean {
  return financialMetricKeys.some((key) => flags[key]);
}

// Pure reducer that merges `data` into `state` (with optional full-`snapshot` staleness marking).
function mergeMetrics(
  state: LiveAccountState,
  data: LiveAccountDataInput,
  snapshot = false,
  forceAuthoritative = false,
) {
  // Detect whether `data` belongs to a different account login than `state.login`.
  const loginChanged = data.login !== undefined && data.login !== state.login;
  if (loginChanged || forceAuthoritative) {
    clearAllOptimisticCloseShields();
  }

  // While an optimistic position close is in flight for the current login, reject stale
  // pre-close WS `metrics_update` frames and non-authoritative REST snapshots so Balance,
  // Equity, Margin, Free Margin, Margin Level, and Floating P/L never snap backwards.
  // Once the broker has confirmed the close, accept an authoritative post-close tokenized
  // WS `metrics_update` immediately instead of waiting for a fallback REST round-trip.
  if (!loginChanged && !forceAuthoritative && hasActiveOptimisticCloseShield()) {
    if (canPostCloseTokenizedMetricsClearShield(state, data)) {
      clearAllOptimisticCloseShields();
    } else {
      const profilePatch: Partial<LiveAccountData> = {};
      if (data.currency !== undefined && data.currency !== state.currency) {
        profilePatch.currency = data.currency;
      }
      if (data.currency_digits !== undefined && data.currency_digits !== state.currency_digits) {
        profilePatch.currency_digits = data.currency_digits;
      }
      if (data.leverage !== undefined && data.leverage !== state.leverage) {
        profilePatch.leverage = data.leverage;
      }

      if (Object.keys(profilePatch).length === 0) {
        return state;
      }

      return { ...state, ...profilePatch };
    }
  }

  const baseState = loginChanged ? initialState : state;

  // Explicit staleness / validity / malformed publication_token check
  const hasExplicitValidityField =
    data.valid !== undefined ||
    data.stale !== undefined ||
    data.available !== undefined ||
    data.status !== undefined ||
    data.publication_token !== undefined ||
    data.calculated_at !== undefined ||
    data.as_of !== undefined ||
    data.source_as_of !== undefined;

  // If the payload is structurally invalid/stale/malformed, mark all financial fields stale.
  const structurallyUnavailable =
    hasExplicitValidityField && isAccountSnapshotStructurallyUnavailable(data);
  if (structurallyUnavailable) {
    return {
      ...baseState,
      ...(data.login !== undefined ? { login: data.login } : {}),
      metricsStatus: 'unavailable' as const,
      hasMetrics: false,
      metricFlags: initialMetricFlags,
      staleMetricFlags: {
        balance: true,
        equity: true,
        margin: true,
        margin_free: true,
        margin_level: true,
        floating: true,
      },
    };
  }

  const valuationUnavailable = isAccountValuationUnavailable(data);

  // Publication token monotonicity guard (Section 4.4)
  if (loginChanged) {
    lastTokenizedMetricUpdateAtMs = 0;
    lastServerMetricsTimestampMs = 0;
    consecutiveLowerPublicationTokenCount = 0;
  }

  const incomingServerTs = readIncomingMetricsServerTimestampMs(data);
  const currentToken = !loginChanged && isValidPublicationToken(state.publication_token)
    ? state.publication_token
    : undefined;

  const incomingTokenRaw = data.publication_token;
  const incomingToken = isValidPublicationToken(incomingTokenRaw) ? incomingTokenRaw : undefined;
  const tokenizedStreamRecentlyActive =
    lastTokenizedMetricUpdateAtMs > 0 &&
    Date.now() - lastTokenizedMetricUpdateAtMs <= TOKENIZED_STREAM_FALLBACK_STALE_MS;

  if (currentToken && !forceAuthoritative) {
    if (incomingTokenRaw === undefined || !incomingToken) {
      if (tokenizedStreamRecentlyActive) {
        // Active tokenized WS stream: ignore untokenized REST financial metrics so older
        // REST polls cannot roll back fresher WS ticks; merge profile metadata only.
        const profilePatch: Partial<LiveAccountData> = {};
        if (data.currency !== undefined) profilePatch.currency = data.currency;
        if (data.currency_digits !== undefined) profilePatch.currency_digits = data.currency_digits;
        if (data.leverage !== undefined) profilePatch.leverage = data.leverage;
        if (Object.keys(profilePatch).length === 0) {
          return state;
        }

        return { ...state, ...profilePatch };
      }
      // WS stream silent/disconnected beyond TOKENIZED_STREAM_FALLBACK_STALE_MS: allow REST snapshot through.
    }

    if (incomingToken) {
      const cmp = comparePublicationTokens(incomingToken, currentToken);

      if (cmp < 0) {
        // Detect backend restart emitting a lower counter/epoch: if the incoming
        // frame carries a strictly newer server timestamp OR the stream was idle
        // beyond the stale window OR >= 2 consecutive lower tokens arrive, reset
        // the publication_token watermark instead of permanently locking out metrics.
        const newerServerTime =
          incomingServerTs !== null &&
          lastServerMetricsTimestampMs > 0 &&
          incomingServerTs > lastServerMetricsTimestampMs;
        consecutiveLowerPublicationTokenCount += 1;
        const looksLikeBackendRestart =
          newerServerTime ||
          !tokenizedStreamRecentlyActive ||
          consecutiveLowerPublicationTokenCount >= 2;
        if (!looksLikeBackendRestart) {
          return state;
        }
        consecutiveLowerPublicationTokenCount = 0;
      } else {
        consecutiveLowerPublicationTokenCount = 0;
      }

      lastTokenizedMetricUpdateAtMs = Date.now();
      if (incomingServerTs !== null && incomingServerTs > lastServerMetricsTimestampMs) {
        lastServerMetricsTimestampMs = incomingServerTs;
      }

      // For an identical publication token, only backfill missing profile metadata (`currency`, `currency_digits`, `leverage`).
      if (cmp === 0) {
        const profilePatch: Partial<LiveAccountData> = {};
        if (!state.currency && data.currency !== undefined) profilePatch.currency = data.currency;
        if (
          (state.currency_digits === undefined || state.currency_digits === null) &&
          data.currency_digits !== undefined
        ) {
          profilePatch.currency_digits = data.currency_digits;
        }

        if (state.leverage === undefined && data.leverage !== undefined) {
          profilePatch.leverage = data.leverage;
        }

        if (Object.keys(profilePatch).length === 0) {
          return state;
        }

        return { ...state, ...profilePatch };
      }
    }
  }

  if (incomingToken) {
    lastTokenizedMetricUpdateAtMs = Date.now();
    consecutiveLowerPublicationTokenCount = 0;
  } else if (forceAuthoritative) {
    consecutiveLowerPublicationTokenCount = 0;
  }
  if (incomingServerTs !== null && incomingServerTs > lastServerMetricsTimestampMs) {
    lastServerMetricsTimestampMs = incomingServerTs;
  }

  // Broker `NO-INVENTED-RATE` not-valued snapshot (`available: false`, e.g.
  // `reason: "margin_unavailable"`): preserve/update settled `balance` and
  // `credit` while marking server-calculated valuation fields stale and
  // setting `metricsStatus: 'unavailable'`.
  if (valuationUnavailable) {
    const normalizedPatch: Partial<LiveAccountData> = {
      metricsStatus: 'unavailable',
      available: false,
      ...(data.reason !== undefined ? { reason: data.reason } : {}),
      ...(data.login !== undefined ? { login: data.login } : {}),
      ...(data.currency !== undefined ? { currency: data.currency } : {}),
      ...(data.currency_digits !== undefined ? { currency_digits: data.currency_digits } : {}),
      ...(data.leverage !== undefined ? { leverage: data.leverage } : {}),
      ...(data.publication_token !== undefined ? { publication_token: data.publication_token } : {}),
      ...(data.calculated_at !== undefined ? { calculated_at: data.calculated_at } : {}),
      ...(data.as_of !== undefined ? { as_of: data.as_of } : {}),
      ...(data.source_as_of !== undefined ? { source_as_of: data.source_as_of } : {}),
      ...(data.broker_id !== undefined ? { broker_id: data.broker_id } : {}),
    };
    if (typeof data.balance === 'number' && Number.isFinite(data.balance)) {
      normalizedPatch.balance = data.balance;
    }
    if (typeof data.credit === 'number' && Number.isFinite(data.credit)) {
      normalizedPatch.credit = data.credit;
    }

    const prevMetricFlags = loginChanged ? initialMetricFlags : state.metricFlags;
    const prevStaleFlags = loginChanged ? initialMetricFlags : state.staleMetricFlags;
    const hasIncomingBalance = normalizedPatch.balance !== undefined;
    const nextMetricFlags: LiveAccountMetricFlags = {
      ...prevMetricFlags,
      balance: prevMetricFlags.balance || hasIncomingBalance,
    };
    const nextStaleFlags: LiveAccountMetricFlags = {
      balance: hasIncomingBalance ? false : prevStaleFlags.balance,
      equity: true,
      margin: true,
      margin_free: true,
      margin_level: true,
      floating: true,
    };

    return {
      ...baseState,
      ...normalizedPatch,
      hasMetrics: hasAnyMetric(nextMetricFlags),
      metricFlags: nextMetricFlags,
      staleMetricFlags: nextStaleFlags,
    };
  }

  // Clamp negative margin sentinels to `0`, round valuation metrics to currency digits
  // so sub-cent jitter doesn't churn state, and set `metricsStatus = 'ok'` when validity fields were present.
  const normalizedData: Partial<LiveAccountData> = { ...data };
  delete (normalizedData as Record<string, unknown>).totalSwap;
  delete (normalizedData as Record<string, unknown>).swap;
  const incomingTotalSwap = readIncomingTotalSwap(data);
  if (incomingTotalSwap !== undefined) {
    normalizedData.total_swap = incomingTotalSwap;
  } else if ('total_swap' in data && data.total_swap !== undefined) {
    delete normalizedData.total_swap;
  }
  if (typeof normalizedData.margin === 'number' && normalizedData.margin < 0) {
    normalizedData.margin = 0;
  }

  const baseCurrencyState = loginChanged ? initialState : state;
  const moneyDigits = resolveStateMoneyDigits({
    currency: normalizedData.currency ?? baseCurrencyState.currency,
    currency_digits: normalizedData.currency_digits ?? baseCurrencyState.currency_digits,
  });
  if (typeof normalizedData.equity === 'number' && Number.isFinite(normalizedData.equity)) {
    normalizedData.equity = roundAccountMetric(normalizedData.equity, moneyDigits);
  }
  if (typeof normalizedData.floating === 'number' && Number.isFinite(normalizedData.floating)) {
    normalizedData.floating = roundAccountMetric(normalizedData.floating, moneyDigits);
  }
  if (typeof normalizedData.margin === 'number' && Number.isFinite(normalizedData.margin)) {
    normalizedData.margin = roundAccountMetric(normalizedData.margin, moneyDigits);
  }
  if (typeof normalizedData.margin_free === 'number' && Number.isFinite(normalizedData.margin_free)) {
    normalizedData.margin_free = roundAccountMetric(normalizedData.margin_free, moneyDigits);
  }

  const hasIncomingValuationMetric =
    typeof data.equity === 'number' ||
    typeof data.margin === 'number' ||
    typeof data.margin_free === 'number' ||
    typeof data.margin_level === 'number' ||
    typeof data.floating === 'number';

  if (hasExplicitValidityField || (state.metricsStatus === 'unavailable' && hasIncomingValuationMetric)) {
    normalizedData.metricsStatus = 'ok';
    if (data.available !== false) {
      normalizedData.available = true;
      normalizedData.reason = undefined;
    }
  }

  // Compute updated readiness and staleness flags.
  const metricFlags = buildMetricFlags(data, loginChanged ? initialMetricFlags : state.metricFlags);
  let staleMetricFlags = clearStaleFlags(data, loginChanged ? initialMetricFlags : state.staleMetricFlags);

  // On a full snapshot, mark any omitted server-calculated metric as stale while retaining its previous value.
  if (snapshot) {
    const previousFlags = staleMetricFlags;
    for (const key of SERVER_CALCULATED_LIVE_METRICS) {
      if (!(key in data) && !staleMetricFlags[key]) {
        if (staleMetricFlags === previousFlags) staleMetricFlags = { ...previousFlags };
        staleMetricFlags[key] = true;
      }
    }
  }

  const hasMetrics = hasAnyMetric(metricFlags);

  // Fast-path no-op: if nothing changed, return the exact `state` reference so subscribers do not re-render.
  if (!loginChanged && metricFlags === state.metricFlags && staleMetricFlags === state.staleMetricFlags
    && hasMetrics === state.hasMetrics
    && (Object.keys(normalizedData) as Array<keyof LiveAccountData>).every(key => Object.is(normalizedData[key], state[key]))) {
    return state;
  }

  return { ...(loginChanged ? initialState : state), ...normalizedData, hasMetrics, metricFlags, staleMetricFlags };
}

/**
 * Global Zustand store for real-time account financial metrics.
 * Designed to be updated frequently (e.g., via WebSocket) without triggering full UI re-renders
 * unless the specific subscribed metric changes.
 */
export const useLiveAccountState = create<LiveAccountState>((set, _get, api) => (
  installFlushableLiveAccountSubscribe(api),
  {
    ...initialState,
    hasMetrics: false,
    metricFlags: initialMetricFlags,
    staleMetricFlags: initialMetricFlags,

    // Partial update entry point (merges present fields without marking missing fields stale).
    updateMetrics: (data) => {
      const wasShielded = hasActiveOptimisticCloseShield();
      set(state => mergeMetrics(state, data));
      if (wasShielded && !hasActiveOptimisticCloseShield()) {
        flushLiveAccountStateNow();
      }
    },

    // Full-snapshot entry point (updates present fields and marks missing server-calculated fields stale).
    applyMetricsSnapshot: (data, options) => {
      const forceAuthoritative = options?.forceAuthoritative === true;
      const wasShielded = hasActiveOptimisticCloseShield();
      set(state => mergeMetrics(state, data, true, forceAuthoritative));
      if (forceAuthoritative || (wasShielded && !hasActiveOptimisticCloseShield())) {
        flushLiveAccountStateNow();
      }
    },

    // Optimistic realized-P/L + margin settlement right when a position closes so all metrics update at 0ms.
    applyOptimisticCloseBalanceDelta: (delta, options) => {
      registerOptimisticCloseShield(options?.ticketIds);
      set((state) => {
        if (!Number.isFinite(delta)) return state;
        const hasStateBalance =
          state.metricFlags.balance || (Number.isFinite(state.balance) && state.balance !== 0);
        const hasFallbackBalance =
          typeof options?.fallbackBalance === 'number' && Number.isFinite(options.fallbackBalance);
        const baseBalance = hasStateBalance
          ? (state.balance !== 0 || !hasFallbackBalance ? state.balance : options!.fallbackBalance!)
          : hasFallbackBalance
            ? options!.fallbackBalance!
            : undefined;

        // Never fabricate a 0 or (0 + delta) balance when live/fallback balance has not hydrated yet.
        if (baseBalance === undefined) return state;

        const moneyDigits = resolveStateMoneyDigits(state);
        const nextBalance = roundAccountMetric(baseBalance + delta, moneyDigits);
        const isFlat = options?.remainingOpenPositions === 0;
        const credit =
          Number.isFinite(state.credit) && state.credit !== undefined
            ? state.credit
            : (typeof options?.fallbackCredit === 'number' && Number.isFinite(options.fallbackCredit)
              ? options.fallbackCredit
              : 0);

        const freedMargin =
          typeof options?.freedMargin === 'number' && Number.isFinite(options.freedMargin) && options.freedMargin !== 0
            ? options.freedMargin
            : 0;
        const currentMargin = Number.isFinite(state.margin) && state.margin > 0 ? state.margin : 0;
        const nextMargin = isFlat
          ? 0
          : freedMargin !== 0
            ? Math.max(0, roundAccountMetric(currentMargin - freedMargin, moneyDigits))
            : currentMargin;

        const hasExplicitRemainingFloating =
          typeof options?.remainingFloating === 'number' && Number.isFinite(options.remainingFloating);
        const hasExplicitRemainingEquityFloating =
          typeof options?.remainingEquityFloating === 'number' && Number.isFinite(options.remainingEquityFloating);
        const currentFloating = Number.isFinite(state.floating) ? state.floating : 0;
        const nextFloating = isFlat
          ? 0
          : hasExplicitRemainingFloating
            ? roundAccountMetric(options!.remainingFloating!, moneyDigits)
            : currentFloating;
        const nextEquityFloating = isFlat
          ? 0
          : hasExplicitRemainingEquityFloating
            ? roundAccountMetric(options!.remainingEquityFloating!, moneyDigits)
            : nextFloating;

        const nextEquity = roundAccountMetric(nextBalance + credit + nextEquityFloating, moneyDigits);
        const nextFreeMargin = roundAccountMetric(nextEquity - nextMargin, moneyDigits);
        const hasMarginLevel = state.margin_level > 0 || state.metricFlags.margin_level;
        const nextMarginLevel =
          nextMargin > 0 && hasMarginLevel
            ? roundAccountMetric((nextEquity / nextMargin) * 100, 2)
            : 0;

        const hasExplicitRemainingTotalSwap =
          typeof options?.remainingTotalSwap === 'number' && Number.isFinite(options.remainingTotalSwap);
        const metricPatch: Partial<LiveAccountData> = {
          balance: nextBalance,
          equity: nextEquity,
          margin: nextMargin,
          margin_free: nextFreeMargin,
          floating: nextFloating,
          ...(isFlat
            ? { total_swap: 0 }
            : hasExplicitRemainingTotalSwap
              ? { total_swap: roundAccountMetric(options!.remainingTotalSwap!, moneyDigits) }
              : {}),
          ...(isFlat || hasMarginLevel ? { margin_level: nextMarginLevel } : {}),
        };

        const nextMetricFlags = buildMetricFlags(metricPatch, state.metricFlags);
        const nextStaleFlags = clearStaleFlags(metricPatch, state.staleMetricFlags);

        return {
          ...state,
          ...metricPatch,
          hasMetrics: true,
          metricFlags: nextMetricFlags,
          staleMetricFlags: nextStaleFlags,
        };
      });
      flushLiveAccountStateNow();
    },

    // Immediately flushes any pending burst-coalesced notifications to subscribers.
    flushNow: () => {
      flushLiveAccountStateNow();
    },

    // Resets all financial numbers and flags back to initial zero/false defaults.
    resetMetrics: () => {
      lastTokenizedMetricUpdateAtMs = 0;
      lastServerMetricsTimestampMs = 0;
      consecutiveLowerPublicationTokenCount = 0;
      clearAllOptimisticCloseShields();
      liveAccountBurstCoalescer?.reset();
      set({
        ...initialState,
        hasMetrics: false,
        metricFlags: initialMetricFlags,
        staleMetricFlags: initialMetricFlags,
      });
    },
  }
));

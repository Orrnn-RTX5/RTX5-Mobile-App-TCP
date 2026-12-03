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
  accountMetricsUnavailable,
  comparePublicationTokens,
  isValidPublicationToken,
} from '../utils/accountMetrics';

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
  updateMetrics: (data: Partial<LiveAccountData>) => void;

  /**
   * Applies a full account snapshot (REST `GET /account/{login}` or a
   * `metrics_update` frame): present metrics are updated, and server-calculated
   * metrics that are missing keep their last value and are marked stale.
   */
  applyMetricsSnapshot: (
    data: Partial<LiveAccountData>,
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

// Default TTL (10 seconds) for shielding optimistic close metrics from stale WS/REST payloads.
const OPTIMISTIC_CLOSE_SHIELD_TTL_MS = 10_000;

// If no tokenized WebSocket metrics frame arrives within this window (e.g. WS disconnected),
// allow untokenized REST snapshots (`GET /account/{login}`, which never emit `publication_token`)
// to refresh live financial metrics instead of permanently locking out REST fallback.
const TOKENIZED_STREAM_FALLBACK_STALE_MS = 15_000;
let lastTokenizedMetricUpdateAtMs = 0;

// Map of optimistically closing ticket IDs -> shield expiration epoch ms.
const pendingOptimisticCloses = new Map<string, number>();

// Lazily prunes expired entries and returns true if any optimistic-close shield is still active.
export function hasActiveOptimisticCloseShield(now = Date.now()): boolean {
  if (pendingOptimisticCloses.size === 0) return false;
  let active = false;
  for (const [ticketId, expiresAt] of pendingOptimisticCloses) {
    if (expiresAt <= now) {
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
  const expiresAt = Date.now() + ttlMs;
  for (const ticketId of ticketIds) {
    const normalized = String(ticketId ?? '').trim();
    if (normalized) {
      pendingOptimisticCloses.set(normalized, expiresAt);
    }
  }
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

const roundAccountMetric2 = (value: number): number => Math.round(value * 100) / 100;

// Default zeroed numeric state before any account metrics arrive.
const initialState: LiveAccountData = {
  login: 0,
  balance: 0,
  credit: undefined,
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
  data: Partial<LiveAccountData>,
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
  if (!loginChanged && !forceAuthoritative && hasActiveOptimisticCloseShield()) {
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

  const baseState = loginChanged ? initialState : state;

  // Explicit staleness / validity / malformed publication_token check
  const hasExplicitValidityField =
    data.valid !== undefined ||
    data.stale !== undefined ||
    data.status !== undefined ||
    data.publication_token !== undefined ||
    data.calculated_at !== undefined ||
    data.as_of !== undefined ||
    data.source_as_of !== undefined;

  // If the payload explicitly reports metrics as invalid/unavailable, mark all financial fields stale.
  if (hasExplicitValidityField && accountMetricsUnavailable(data)) {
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

  // Publication token monotonicity guard (Section 4.4)
  if (loginChanged) {
    lastTokenizedMetricUpdateAtMs = 0;
  }

  const currentToken = !loginChanged && isValidPublicationToken(state.publication_token)
    ? state.publication_token
    : undefined;

  const incomingTokenRaw = data.publication_token;
  const incomingToken = isValidPublicationToken(incomingTokenRaw) ? incomingTokenRaw : undefined;
  const tokenizedStreamRecentlyActive =
    lastTokenizedMetricUpdateAtMs > 0 &&
    Date.now() - lastTokenizedMetricUpdateAtMs <= TOKENIZED_STREAM_FALLBACK_STALE_MS;

  if (currentToken && !forceAuthoritative) {
    if (incomingTokenRaw === undefined) {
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

      // Reject older publication tokens completely.
      if (cmp < 0) {
        return state;
      }

      lastTokenizedMetricUpdateAtMs = Date.now();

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
  }

  // Clamp negative margin sentinels to `0` and set `metricsStatus = 'ok'` when validity fields were present.
  const normalizedData: Partial<LiveAccountData> = { ...data };
  if (typeof normalizedData.margin === 'number' && normalizedData.margin < 0) {
    normalizedData.margin = 0;
  }

  if (hasExplicitValidityField) {
    normalizedData.metricsStatus = 'ok';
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
    updateMetrics: (data) => set(state => mergeMetrics(state, data)),

    // Full-snapshot entry point (updates present fields and marks missing server-calculated fields stale).
    applyMetricsSnapshot: (data, options) => set(state => mergeMetrics(state, data, true, options?.forceAuthoritative === true)),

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

        const nextBalance = roundAccountMetric2(baseBalance + delta);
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
            ? Math.max(0, roundAccountMetric2(currentMargin - freedMargin))
            : currentMargin;

        const hasExplicitRemainingFloating =
          typeof options?.remainingFloating === 'number' && Number.isFinite(options.remainingFloating);
        const currentFloating = Number.isFinite(state.floating) ? state.floating : 0;
        const nextFloating = isFlat
          ? 0
          : hasExplicitRemainingFloating
            ? roundAccountMetric2(options!.remainingFloating!)
            : currentFloating;

        const nextEquity = roundAccountMetric2(nextBalance + credit + nextFloating);
        const nextFreeMargin = roundAccountMetric2(nextEquity - nextMargin);
        const hasMarginLevel = state.margin_level > 0 || state.metricFlags.margin_level;
        const nextMarginLevel =
          nextMargin > 0 && hasMarginLevel
            ? roundAccountMetric2((nextEquity / nextMargin) * 100)
            : 0;

        const metricPatch: Partial<LiveAccountData> = {
          balance: nextBalance,
          equity: nextEquity,
          margin: nextMargin,
          margin_free: nextFreeMargin,
          floating: nextFloating,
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

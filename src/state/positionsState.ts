// ============================================================================
// FILE: src/state/positionsState.ts
//
// WHAT THIS FILE DOES:
// Defines the central Zustand store (`usePositionsState`) and session-scoped
// AsyncStorage persistence layer for open trading positions, primed single-ticket
// snapshots, known open positions during the current session, and recently closed
// positions synthesized locally for immediate History fallback.
//
// Also coordinates:
// - Optimistic position closing (`beginOptimisticClose`, `finishOptimisticClose`,
//   `rollbackOptimisticClose`) with a 60-second suppression window so stale REST
//   polls cannot briefly resurrect a closed position row.
// - Per-ticket Modify Position reconciliation (`applyPositionReconciliation`) and
//   mutation-barrier gating so overlapping background polls cannot overwrite an
//   in-flight SL/TP edit.
// - Incremental WebSocket position updates (`upsertPosition`) and full snapshot
//   merges (`applyPositionsSnapshot`, `refreshPositions`).
// - Debounced, session-isolated AsyncStorage caching of open positions and
//   automatic teardown (`resetPositionsSessionState`) on broker session transition.
//
// WHAT THIS DOES IN THE UI:
// - Directly drives the Open Positions list and floating P/L summary on the
//   Trade screen (`TradeScreen`), the live entry/SL/TP lines on the Chart
//   (`ChartScreen`), and the pre-populated ticket details on the Modify Position
//   and Close Position screens (`positionSnapshots`).
// - Synthesizes `recentlyClosedPositions` when a position closes so the History
//   screen (`HistoryScreen`) can immediately display the closed trade row even
//   before the backend closed-history endpoint finishes indexing it.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Position / Ticket: an active open trade identified by a unique ticket ID.
// - Optimistic close: hiding a closed trade right away on tap, then rolling it
//   back only if the broker server rejects the close.
// - Reconciliation: replacing local guesses with the broker server's latest list.
// - Mutation barrier: a short shield while a Stop Loss / Take Profit edit is in
//   flight so a background refresh cannot overwrite the user's edit.
// - Debounce: waiting briefly until rapid updates pause before saving to disk.
// ============================================================================

// Import `create` from Zustand to construct the reactive positions store.
import { create } from 'zustand';

// Import AsyncStorage to persist and hydrate session-scoped open position caches on device.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Import the storage key prefix shared with the session cache janitor.
import { OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX } from './sessionCacheStorage';

// Import the normalized frontend `PositionItem` domain model.
import type { PositionItem } from '../domain/tradingModels';

// Import account summary helpers to opportunistically refresh account metrics when positions refresh.
import { getAccountSummary, hasRecentAccountSummarySync } from '../api/account';

// Import the positions REST client and backend DTO types (`Position`, `ClosedPosition`).
import { positionsApi, type ClosedPosition, type Position } from '../api/positions';

// Import the backend `Deal` DTO type for synthesizing immediate 0ms closing deals on History -> Deals.
import type { Deal } from '../api/deals';

// Import the shared React Query client so terminal position events can invalidate history/deal queries.
import { appQueryClient } from './providers/AppProviders';

// Import helper to resolve the currently active trading login string.
import { resolveTradingLoginString } from './tradingLogin';

// Import helper to invalidate React Query roots scoped to the current authenticated session.
import { invalidateCurrentSessionQueryRoots } from '../query/authenticatedQueryScope';

// Import trading error classification and Retry-After header parsing utilities.
import {
  classifyTradingError,
  createFrontendTradingError,
  parseRetryAfterSeconds,
  type TradingApiError,
  type TradingErrorFeedback,
} from '../api/tradingErrors';

// Import the sentinel symbol constant and DTO-to-PositionItem mapper.
import { UNKNOWN_POSITION_SYMBOL, mapPositionToItem } from './positionsMapper';

// Import pure position merging, deduplication, lookup, and terminal-detection helpers.
import {
  arePositionItemsShallowEqual,
  buildOpenPositionsCacheSignature,
  buildMergedPositions,
  comparePositionsNewestFirst,
  dedupePositionsById,
  findExistingPosition,
  isTerminalPositionUpdate,
  shouldClearPositionsForLoginSwitch,
} from './positionsState.helpers';

// Import active broker session capture, identity comparison, and transition subscription helpers.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionIdentity,
} from './activeBrokerSession';

// Import the mutation barrier helpers so background position polls do not clobber SL/TP edits.
import {
  canCommitUncoordinatedPositionsRead,
  capturePositionsMutationBarrier,
  hasProtectedPositionsMutation,
  invalidatePendingPositionsReads,
} from './positionsMutationBarrier';

// Import shared burst-coalescing store subscriber helper so live updates avoid mid-burst redraws.
import {
  installBurstCoalescedSubscribe,
  type BurstCoalescedSubscribeController,
} from './storeBurstCoalescer';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

// Lazy loader preserves isolated VM-sandbox memory tests that stub only core store deps.
type SlTpMonitorModule = typeof import('../market/slTpTriggerReconcileMonitor');
let cachedSlTpMonitorModule: SlTpMonitorModule | null = null;
let attemptedSlTpMonitorLoad = false;
const readSlTpMonitorModule = (): SlTpMonitorModule | null => {
  if (attemptedSlTpMonitorLoad) return cachedSlTpMonitorModule;
  attemptedSlTpMonitorLoad = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedSlTpMonitorModule = require('../market/slTpTriggerReconcileMonitor') as SlTpMonitorModule;
    return cachedSlTpMonitorModule;
  } catch {
    return null;
  }
};

// Optional execution details supplied when recording a newly closed position locally.
export type ClosedPositionRecordDetails = Readonly<{
  // Final execution close price if reported by the close response.
  closePrice?: number;

  // Final realized gross profit/loss (excluding swap/commission/fee) if reported by the close response.
  profit?: number;

  // Final accumulated swap fee if reported by the close response.
  swap?: number;

  // Final broker commission if reported by the close response.
  commission?: number;

  // Final broker fee if reported by the close response.
  fee?: number;

  // Final closing deal ticket ID if reported by the close response.
  dealTicket?: number | string;

  // Final closing order ticket ID if reported by the close response.
  orderTicket?: number | string;

  // Unix timestamp in seconds when the position closed.
  closeTimeSeconds?: number;

  // Account login string or number owning the closed position.
  accountLogin?: string | number | null;
}>;

// Shape of the `usePositionsState` Zustand store.
type PositionsState = {
  // UI: List of open positions rendered on the Trade screen and drawn as price lines on the Chart.
  positions: PositionItem[];

  // UI: Per-ticket snapshots keyed by ticket ID so Modify/Close Position screens open instantly with prefilled data.
  positionSnapshots: Record<string, PositionItem>;

  // Session-retained history of open positions seen during the active session (used to synthesize closed records if a ticket disappears).
  knownOpenPositions: PositionItem[];

  // UI: Locally synthesized closed positions merged into the History screen until backend history catches up.
  recentlyClosedPositions: ClosedPosition[];

  // UI: Locally synthesized closing (`entry_out`) deals merged into History -> Deals at 0ms until backend deals catch up.
  recentlyClosedDeals: Deal[];

  // UI: True while an authoritative REST positions refresh is in flight for the active account.
  isLoading: boolean;

  // Account login string of the most recent REST fetch initiation.
  lastFetchLogin: string | null;

  // Account login string whose positions have been hydrated from cache or REST.
  hydratedLogin: string | null;

  // UI: Classified error feedback from the last failed positions refresh, if any.
  lastError: TradingErrorFeedback | null;

  // Directly replaces the open positions array (filtering out any optimistically closing tickets).
  setPositions: (positions: PositionItem[]) => void;

  // Resets all open, snapshot, known, and recently closed positions in the store.
  clearPositions: () => void;

  // UI: Primes a single position snapshot by ticket ID before opening the Modify or Close Position screen.
  primePositionSnapshot: (position: PositionItem) => void;

  // Clears one primed position snapshot by ID, or all snapshots when called without arguments.
  clearPositionSnapshot: (positionId?: string | number) => void;

  // UI: Records a locally synthesized closed position so it appears immediately on the History tab.
  recordClosedPosition: (position: PositionItem, details?: ClosedPositionRecordDetails) => void;

  recordClosedPositionsBatch: (entries: Array<{ position: PositionItem; details?: ClosedPositionRecordDetails }>) => void;

  // UI: Removes a single position by ticket ID from the open positions list and snapshots.
  removePosition: (positionId: string | number) => void;

  // UI: Immediately hides a position row when the user taps Close and suppresses it from polls for 60s.
  beginOptimisticClose: (positionId: string | number) => void;

  // UI: Atomically records and hides a batch of positions (Close All / Profitable / Losing / Buy / Sell)
  // in a single store update so both the Trade list and Chart WebView clear every closed line at once.
  beginOptimisticCloseBatch: (
    entries: readonly Readonly<{
      position: PositionItem;
      details?: ClosedPositionRecordDetails;
    }>[],
  ) => void;

  // Finalizes an optimistic close after the backend confirms the close request.
  finishOptimisticClose: (positionId: string | number) => void;

  // Finalizes a batch of optimistic closes in one store pass without triggering N re-renders.
  finishOptimisticCloseBatch: (positionIds: readonly (string | number)[]) => void;

  // UI: Restores a position row back into the open list if an optimistic close request fails.
  rollbackOptimisticClose: (position: PositionItem) => void;

  // UI: Locally shrinks a position after a broker-confirmed partial close, scaling margin down in proportion.
  commitPartialPositionClose: (positionId: string | number, remainingVolume: number) => void;

  // UI: Optimistically updates the SL/TP levels on one open position after a confirmed protection edit.
  patchPositionProtection: (
    positionId: string | number,
    patch: { sl?: number; tp?: number },
  ) => void;

  // Merges a batch of raw backend position DTOs into the store.
  applyPositionsSnapshot: (
    dtos: any[],
    accountLogin?: string,
    options?: Parameters<typeof buildMergedPositions>[2],
  ) => void;

  // Reconciles a single position ticket from the Modify Position coordinator's authoritative read.
  applyPositionReconciliation: (
    positionId: string | number,
    dto: Record<string, unknown> | undefined,
    accountLogin?: string,
  ) => void;

  // Applies an incremental single-position WebSocket or optimistic update.
  upsertPosition: (dto: any) => void;

  // UI: Hydrates cached open positions from AsyncStorage so the Trade screen paints without an empty flash.
  hydrateCachedPositions: (accountLogin: string) => Promise<void>;

  // UI: Fetches authoritative open positions from `GET /positions/{login}` for the Trade screen and Chart.
  refreshPositions: (accountLogin: string) => Promise<void>;
};

// Opt-in diagnostic logging flag controlled via `EXPO_PUBLIC_DEBUG_POSITIONS_STATE=true`.
const DEBUG_POSITIONS_STATE =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_POSITIONS_STATE === 'true';

// Fallback cooldown (in seconds) when the positions endpoint returns HTTP 429 without a Retry-After header.
const DEFAULT_RATE_LIMIT_BACKOFF_SECONDS = 30;

// Per-session-namespace map storing the epoch millisecond timestamp until which REST refreshes are rate-limited.
const positionsRateLimitUntilByNamespace = new Map<string, number>();

// Storage key prefix for persisted open-position snapshots in AsyncStorage.
const OPEN_POSITIONS_CACHE_PREFIX = OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX;

// Duration (60 seconds) during which an optimistically closed ticket is suppressed from stale polls.
const OPTIMISTIC_CLOSE_SUPPRESS_MS = 60_000;

// After a close tap we hide that ticket immediately. This guard stops a stale
// positions poll from briefly adding the same position back before backend sync.
const optimisticCloseUntilByPositionId = new Map<string, number>();

// Duration (15 seconds) during which a lagging poll snapshot must not undo a confirmed partial close.
const PARTIAL_CLOSE_VOLUME_GUARD_MS = 15_000;

// Per-ticket reduced volume after a confirmed partial close, kept until the broker snapshot agrees.
const partialCloseVolumeGuardByPositionId = new Map<string, { volume: number; untilMs: number }>();

const pruneExpiredPositionGuards = (now = Date.now()): void => {
  optimisticCloseUntilByPositionId.forEach((until, id) => {
    if (until <= now) {
      optimisticCloseUntilByPositionId.delete(id);
    }
  });
  partialCloseVolumeGuardByPositionId.forEach((guard, id) => {
    if (guard.untilMs <= now) {
      partialCloseVolumeGuardByPositionId.delete(id);
    }
  });
};

// Clamps any incoming position whose volume is still higher than a just-confirmed partial close.
//
// A poll that started before the broker applied the partial close can carry the old
// larger volume for a few seconds. While the guard is active, that stale higher volume
// is pulled back down to the confirmed remaining volume (with margin scaled in the same
// proportion). An equal or smaller incoming volume means the broker snapshot now agrees,
// so the guard is cleared right away. Expired guards are dropped lazily.
const applyPartialCloseVolumeGuard = (positions: PositionItem[]): PositionItem[] => {
  if (partialCloseVolumeGuardByPositionId.size === 0) {
    return positions;
  }

  const now = Date.now();
  let changed = false;

  const nextPositions = positions.map((position) => {
    const key = String(position.id);
    const guard = partialCloseVolumeGuardByPositionId.get(key);
    if (!guard) {
      return position;
    }

    if (guard.untilMs <= now) {
      partialCloseVolumeGuardByPositionId.delete(key);
      return position;
    }

    if (!(position.volume > guard.volume + 1e-9)) {
      partialCloseVolumeGuardByPositionId.delete(key);
      return position;
    }

    changed = true;
    const nextMargin =
      typeof position.margin === 'number' &&
      Number.isFinite(position.margin) &&
      position.volume > 0
        ? position.margin * (guard.volume / position.volume)
        : position.margin;

    return {
      ...position,
      volume: guard.volume,
      ...(nextMargin !== undefined ? { margin: nextMargin } : {}),
    };
  });

  return changed ? nextPositions : positions;
};

// Persisted JSON envelope written to AsyncStorage for session-scoped open positions.
type CachedOpenPositionsPayload = {
  // Schema version tag (version 2 requires full broker/account/sessionEpoch binding).
  version: 2;

  // Unique cache namespace of the active broker session.
  cacheNamespace: string;

  // Canonical broker identifier.
  brokerId: string;

  // Account login string.
  accountLogin: string;

  // Monotonic session epoch from the active broker session controller.
  sessionEpoch: number;

  // Epoch milliseconds when the cache entry was written.
  savedAt: number;

  // Normalized array of open positions.
  positions: PositionItem[];
};

// Immutable scope descriptor captured before reading or writing the open-positions cache.
type PositionsCacheScope = Readonly<{
  // Session cache namespace string.
  cacheNamespace: string;

  // Broker ID string.
  brokerId: string;

  // Account login string.
  accountLogin: string;

  // Session epoch number.
  sessionEpoch: number;

  // Full active broker session identity used to verify the session is still current.
  identity: ActiveBrokerSessionIdentity;

  // Local reset generation counter to invalidate in-flight operations across session resets.
  resetGeneration: number;
}>;

// Queued debounced AsyncStorage write entry for a session namespace.
type PendingOpenPositionsCacheWrite = Readonly<{
  // Captured session scope for the write.
  scope: PositionsCacheScope;

  // Normalized positions array to persist.
  positions: PositionItem[];

  // Compact content signature used to skip redundant writes.
  signature: string;
}>;

// Pending debounced cache writes keyed by `cacheNamespace`.
const pendingOpenPositionsCacheWrites = new Map<string, PendingOpenPositionsCacheWrite>();

// Last written or scheduled cache signature per `cacheNamespace` to avoid duplicate disk I/O.
const latestOpenPositionsCacheSignatureByNamespace = new Map<string, string>();

// Active 250ms debounce timer handle for flushing queued open-position cache writes.
let openPositionsCacheWriteTimer: ReturnType<typeof setTimeout> | null = null;

// Monotonically increasing counter bumped whenever `resetPositionsSessionState` runs.
let positionsCacheResetGeneration = 0;

// When a refresh is already in flight for an account, later callers (post-trade
// sync, Trade tab focus) used to no-op and never re-run. Queue one follow-up so
// a place-order success always lands in positionsState after the in-flight fetch.
const pendingPositionsRefreshLogins = new Set<string>();

// Map of currently running `refreshPositions` promises keyed by normalized account login.
const positionsRefreshInFlightByLogin = new Map<string, Promise<void>>();

// Per-login set of SL/TP-crossed ticket IDs whose 60s `clientCreatedAt` retention
// must be bypassed on the next authoritative `GET /positions/{login}` merge.
const pendingBypassOptimisticPreserveIdsByLogin = new Map<string, Set<string>>();

const queueSlTpCrossedOptimisticPreserveBypass = (
  accountLogin: string,
  ticketIds: readonly string[],
): void => {
  const normalizedLogin = String(accountLogin ?? '').trim();
  if (!normalizedLogin || ticketIds.length === 0) return;
  let bucket = pendingBypassOptimisticPreserveIdsByLogin.get(normalizedLogin);
  if (!bucket) {
    bucket = new Set<string>();
    pendingBypassOptimisticPreserveIdsByLogin.set(normalizedLogin, bucket);
  }
  for (const rawId of ticketIds) {
    const id = String(rawId ?? '').trim();
    if (id) bucket.add(id);
  }
};

// Tracks single-pass retry after a mutation-barrier race so an overlapped poll never
// drops silently for 30s while still preventing unbounded retry loops.
const barrierRetryQueuedByLogin = new Set<string>();

// Helper that logs informational messages only when `EXPO_PUBLIC_DEBUG_POSITIONS_STATE` is enabled.
const logPositionsStateDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (DEBUG_POSITIONS_STATE) {
    console.log(...args);
  }
};

// Helper that logs warning diagnostics only when `EXPO_PUBLIC_DEBUG_POSITIONS_STATE` is enabled.
const warnPositionsStateDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (DEBUG_POSITIONS_STATE) {
    console.log(...args);
  }
};

// Builds the AsyncStorage key for a given session `cacheNamespace`.
const getOpenPositionsCacheKey = (cacheNamespace: string): string =>
  `${OPEN_POSITIONS_CACHE_PREFIX}:${encodeURIComponent(cacheNamespace)}`;

// Captures the current active broker session scope if it matches the target `accountLogin`.
const capturePositionsCacheScope = (
  accountLogin?: string | null,
): PositionsCacheScope | null => {
  // Read the active broker session snapshot.
  const capture = captureActiveBrokerSession();

  // If no authenticated session is active, caching is disabled.
  if (!capture) {
    return null;
  }

  // Normalize the requested login (defaulting to the active session's login).
  const normalizedLogin = String(accountLogin ?? capture.session.accountLogin).trim();

  // Reject if the login is blank or does not match the active session's account login.
  if (!normalizedLogin || normalizedLogin !== capture.session.accountLogin) {
    return null;
  }

  // Return an immutable scope descriptor binding namespace, broker, login, epoch, identity, and reset generation.
  return Object.freeze({
    cacheNamespace: capture.session.cacheNamespace,
    brokerId: capture.session.brokerId,
    accountLogin: capture.session.accountLogin,
    sessionEpoch: capture.session.sessionEpoch,
    identity: getActiveBrokerSessionIdentity(capture.session),
    resetGeneration: positionsCacheResetGeneration,
  });
};

// Verifies that a previously captured `PositionsCacheScope` still matches the live broker session.
const isPositionsCacheScopeCurrent = (scope: PositionsCacheScope): boolean => {
  // Capture the current active broker session.
  const capture = captureActiveBrokerSession();

  // Confirm no session reset occurred, the namespace matches, and the session identity is still current.
  return (
    scope.resetGeneration === positionsCacheResetGeneration &&
    capture?.session.cacheNamespace === scope.cacheNamespace &&
    isActiveBrokerSessionCurrent(scope.identity)
  );
};

// Extracts a trimmed string position ID from a raw DTO or PositionItem object.
const resolvePositionId = (value: unknown): string | null => {
  // Ignore primitives and nullish values.
  if (!value || typeof value !== 'object') {
    return null;
  }

  // Check common backend and frontend ticket ID property names in priority order.
  const source = value as Record<string, unknown>;
  const id = source.ticket ?? source.position_ticket ?? source.position_id ?? source.order_ticket ?? source.id;
  if (id === undefined || id === null) {
    return null;
  }

  // Trim and return non-empty string IDs.
  const normalized = String(id).trim();

  return normalized ? normalized : null;
};

// Records a 60-second optimistic-close suppression deadline for `positionId`.
const markPositionOptimisticallyClosing = (positionId: string | number) => {
  const now = Date.now();
  if (optimisticCloseUntilByPositionId.size > 32) pruneExpiredPositionGuards(now);
  optimisticCloseUntilByPositionId.set(String(positionId), now + OPTIMISTIC_CLOSE_SUPPRESS_MS);
};

// Removes the optimistic-close suppression entry for `positionId` (used on rollback).
const clearPositionOptimisticallyClosing = (positionId: string | number) => {
  optimisticCloseUntilByPositionId.delete(String(positionId));
};

// Returns true if `positionId` is currently within its 60-second optimistic-close suppression window.
const isPositionOptimisticallyClosing = (positionId: string | number | null | undefined): boolean => {
  // Nullish IDs are never suppressed.
  if (positionId === undefined || positionId === null) {
    return false;
  }

  // Look up the deadline for this ticket ID.
  const key = String(positionId);
  const suppressUntil = optimisticCloseUntilByPositionId.get(key);
  if (!suppressUntil) {
    return false;
  }

  // Lazily evict expired suppression entries once the deadline has passed.
  if (suppressUntil <= Date.now()) {
    optimisticCloseUntilByPositionId.delete(key);
    return false;
  }

  return true;
};

// Caches parsed `openTime` millisecond timestamps per item so O(N log N) sorting
// during multi-order bursts allocates zero `Date` objects.
const openTimeMsCache = new WeakMap<object, { raw: unknown; ms: number }>();

const parseOpenTimeMs = (item: Pick<PositionItem, 'openTime'>): number => {
  const cached = openTimeMsCache.get(item);
  if (cached && cached.raw === item.openTime) return cached.ms;
  const ms = Date.parse(item.openTime);
  const resolved = Number.isFinite(ms) ? ms : 0;
  openTimeMsCache.set(item, { raw: item.openTime, ms: resolved });

  return resolved;
};

// Returns a new array of positions sorted from newest `openTime` to oldest with deterministic ticket-ID tie-breaking.
const sortPositionsNewestFirst = (positions: PositionItem[]): PositionItem[] =>
  [...positions].sort((a, b) => comparePositionsNewestFirst(a, b, parseOpenTimeMs(a), parseOpenTimeMs(b)));

// Filters out any positions that are currently marked as optimistically closing.
const withoutOptimisticallyClosingPositions = (positions: PositionItem[]): PositionItem[] => {
  const filtered = positions.filter((position) => !isPositionOptimisticallyClosing(position.id));

  // Preserve the input identity when nothing was removed so unchanged
  // snapshots do not fan out as store updates to every subscribed screen.
  return filtered.length === positions.length ? positions : filtered;
};

// Creates a clean, serializable copy of a `PositionItem` for caching in AsyncStorage or session memory.
const clonePositionForCache = (position: PositionItem): PositionItem => ({
  id: String(position.id),
  symbol: position.symbol,
  side: position.side === 'sell' ? 'sell' : 'buy',
  volume: Number(position.volume) || 0,
  openPrice: Number(position.openPrice) || 0,
  currentPrice: Number(position.currentPrice) || Number(position.openPrice) || 0,
  pnl: Number(position.pnl) || 0,
  swap: Number(position.swap) || 0,
  commission: Number(position.commission) || 0,
  openTime: position.openTime,
  sl: Number(position.sl) || 0,
  tp: Number(position.tp) || 0,
  clientCreatedAt: position.clientCreatedAt,
  clientModifiedAt: position.clientModifiedAt,
  pnlReported: position.pnlReported,
});

// Validates and normalizes an unknown array of positions before writing to or reading from AsyncStorage.
const normalizeCachedPositions = (positions: unknown): PositionItem[] => {
  if (!Array.isArray(positions)) {
    return [];
  }

  // Run through `buildMergedPositions` to filter out terminal or malformed entries and clone each item.
  return buildMergedPositions([], positions, { preserveMissingExisting: true }).map(clonePositionForCache);
};

// Flushes all queued open-position cache writes to AsyncStorage after the 250ms debounce timer fires.
const flushOpenPositionsCacheWrites = () => {
  // Clear the timer handle and snapshot the pending writes map.
  openPositionsCacheWriteTimer = null;
  const writes = Array.from(pendingOpenPositionsCacheWrites.entries());
  pendingOpenPositionsCacheWrites.clear();

  // Process each pending namespace write.
  writes.forEach(([, pendingWrite]) => {
    const { scope, positions, signature } = pendingWrite;

    // Skip if the broker session changed or was reset since the write was scheduled.
    if (!isPositionsCacheScopeCurrent(scope)) {
      return;
    }

    const key = getOpenPositionsCacheKey(scope.cacheNamespace);

    // When no open positions remain, remove the AsyncStorage key rather than storing an empty array.
    if (positions.length === 0) {
      void AsyncStorage.removeItem(key).catch((error) => {
        if (latestOpenPositionsCacheSignatureByNamespace.get(scope.cacheNamespace) === signature) {
          latestOpenPositionsCacheSignatureByNamespace.delete(scope.cacheNamespace);
        }

        warnPositionsStateDiagnostic('[PositionsState] Failed to clear cached positions', error);
      });

      return;
    }

    const normalizedPositions = normalizeCachedPositions(positions);

    // Build the versioned cache envelope bound to the session's namespace, broker, login, and epoch.
    const payload: CachedOpenPositionsPayload = {
      version: 2,
      cacheNamespace: scope.cacheNamespace,
      brokerId: scope.brokerId,
      accountLogin: scope.accountLogin,
      sessionEpoch: scope.sessionEpoch,
      savedAt: Date.now(),
      positions: normalizedPositions,
    };

    // Persist the JSON payload to AsyncStorage and roll back the signature cache on failure.
    void AsyncStorage.setItem(key, JSON.stringify(payload)).catch((error) => {
      if (latestOpenPositionsCacheSignatureByNamespace.get(scope.cacheNamespace) === signature) {
        latestOpenPositionsCacheSignatureByNamespace.delete(scope.cacheNamespace);
      }

      warnPositionsStateDiagnostic('[PositionsState] Failed to persist cached positions', error);
    });
  });
};

// Schedules a debounced AsyncStorage write of `positions` for `accountLogin` if the content signature changed.
const scheduleOpenPositionsCacheWrite = (accountLogin: string | null | undefined, positions: PositionItem[]) => {
  // Capture the active session scope; abort if no matching session is active.
  const scope = capturePositionsCacheScope(accountLogin);
  if (!scope) {
    return;
  }

  // Compute a deterministic signature of the open positions and skip if identical to the last write.
  const signature = buildOpenPositionsCacheSignature(positions);
  if (latestOpenPositionsCacheSignatureByNamespace.get(scope.cacheNamespace) === signature) {
    return;
  }

  // Record the new signature and enqueue the normalized positions payload.
  latestOpenPositionsCacheSignatureByNamespace.set(scope.cacheNamespace, signature);

  // Defer expensive normalization/cloning until the 250ms debounce flushes.
  pendingOpenPositionsCacheWrites.set(scope.cacheNamespace, {
    scope,
    positions: positions.slice(),
    signature,
  });

  // Keep coalescing into the existing 250ms timer if one is already armed.
  if (openPositionsCacheWriteTimer) {
    return;
  }

  openPositionsCacheWriteTimer = setTimeout(flushOpenPositionsCacheWrites, 250);
};

// Reads and validates cached open positions from AsyncStorage for the given `PositionsCacheScope`.
const readCachedOpenPositions = async (scope: PositionsCacheScope): Promise<PositionItem[]> => {
  try {
    // Read the raw JSON string from the namespace-specific key.
    const rawValue = await AsyncStorage.getItem(getOpenPositionsCacheKey(scope.cacheNamespace));

    // Abort if nothing was stored or the session changed while awaiting AsyncStorage.
    if (!rawValue || !isPositionsCacheScopeCurrent(scope)) {
      return [];
    }

    // Parse the stored envelope and verify every identity field matches the captured scope.
    const payload = JSON.parse(rawValue) as Partial<CachedOpenPositionsPayload>;
    const payloadMatchesScope =
      payload.version === 2 &&
      payload.cacheNamespace === scope.cacheNamespace &&
      payload.brokerId === scope.brokerId &&
      payload.accountLogin === scope.accountLogin &&
      payload.sessionEpoch === scope.sessionEpoch;

    // Normalize and return the cached positions only when the scope matches.
    return payloadMatchesScope
      ? normalizeCachedPositions(payload.positions)
      : [];
  } catch (error) {
    warnPositionsStateDiagnostic('[PositionsState] Failed to hydrate cached positions', error);
    return [];
  }
};

// Extracts a numeric `Retry-After` duration in seconds from an HTTP error's headers, if present.
const getRetryAfterSeconds = (error: unknown): number | null => {
  const headers = (error as TradingApiError | undefined)?.headers;
  const retryAfter = headers?.['retry-after'];
  if (!retryAfter) {
    return null;
  }

  return parseRetryAfterSeconds(retryAfter);
};

// Upper bound on retained known-open and synthesized recently-closed positions per session.
const MAX_RETAINED_SESSION_POSITIONS = 150;

// Parses a position open/close timestamp (number or string in seconds, ms, or ISO format) into Unix seconds.
const parsePositionOpenTimeSeconds = (openTime: unknown, fallbackSeconds: number): number => {
  // Handle numeric timestamps (values > 4.2e10 are treated as milliseconds and divided by 1000).
  if (typeof openTime === 'number' && Number.isFinite(openTime) && openTime > 0) {
    return openTime > 4.2e10 ? Math.floor(openTime / 1000) : Math.floor(openTime);
  }

  // Handle numeric strings or ISO-8601 date strings.
  if (typeof openTime === 'string' && openTime.trim() !== '') {
    const asNumber = Number(openTime);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber > 4.2e10 ? Math.floor(asNumber / 1000) : Math.floor(asNumber);
    }

    const parsedMs = new Date(openTime).getTime();
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.floor(parsedMs / 1000);
    }
  }

  return fallbackSeconds;
};

// Merges newly observed open positions into the session's `knownOpenPositions` ring buffer (capped at 500).
const mergeKnownOpenPositions = (
  existing: PositionItem[],
  incoming: PositionItem[],
): PositionItem[] => {
  if (incoming.length === 0) {
    return existing;
  }

  // Fast path for single-item live updates when below the 500-entry eviction threshold:
  // avoid allocating a Map or cloning the array when nothing actually changed.
  if (incoming.length === 1 && existing.length < MAX_RETAINED_SESSION_POSITIONS) {
    const position = incoming[0];
    const id = String(position.id ?? '').trim();
    if (!id || !position.symbol || position.symbol === UNKNOWN_POSITION_SYMBOL) {
      return existing;
    }

    const candidate = clonePositionForCache(position);
    for (let index = existing.length - 1; index >= 0; index -= 1) {
      if (String(existing[index].id ?? '').trim() === id) {
        if (arePositionItemsShallowEqual(existing[index], candidate)) {
          return existing;
        }

        break;
      }
    }
  }

  const byId = new Map<string, PositionItem>();
  let existingAllValidAndUnique = existing.length < MAX_RETAINED_SESSION_POSITIONS;

  // Seed with existing known positions that have a valid ticket ID and symbol.
  existing.forEach((position) => {
    const id = String(position.id ?? '').trim();
    if (id && position.symbol && position.symbol !== UNKNOWN_POSITION_SYMBOL) {
      if (byId.has(id)) {
        existingAllValidAndUnique = false;
      }

      byId.set(id, position);
    } else {
      existingAllValidAndUnique = false;
    }
  });

  let changed = !existingAllValidAndUnique;

  // Overwrite with newer snapshots and move updated entries to the end of insertion order.
  incoming.forEach((position) => {
    const id = String(position.id ?? '').trim();
    if (id && position.symbol && position.symbol !== UNKNOWN_POSITION_SYMBOL) {
      const candidate = clonePositionForCache(position);
      const prev = byId.get(id);
      if (prev && arePositionItemsShallowEqual(prev, candidate)) {
        if (!changed && existing.length <= MAX_RETAINED_SESSION_POSITIONS) {
          return;
        }
      } else {
        changed = true;
      }

      byId.delete(id);
      byId.set(id, candidate);
    }
  });

  if (!changed && existing.length <= MAX_RETAINED_SESSION_POSITIONS) {
    return existing;
  }

  const values = [...byId.values()];

  // Retain at most the newest 500 positions in session memory.
  return values.length > MAX_RETAINED_SESSION_POSITIONS
    ? values.slice(values.length - MAX_RETAINED_SESSION_POSITIONS)
    : values;
};

const removeIdsFromKnownOpenPositions = (existing: PositionItem[], removedIds: ReadonlySet<string>): PositionItem[] => { if (existing.length === 0 || removedIds.size === 0) return existing; const filtered = existing.filter((p) => !removedIds.has(String(p.id))); return filtered.length === existing.length ? existing : filtered; };

// Looks up a position by ID across active `positions`, primed `positionSnapshots`, and `knownOpenPositions`.
const findKnownPositionById = (
  state: Pick<PositionsState, 'positions' | 'positionSnapshots' | 'knownOpenPositions'>,
  positionId: string | number,
): PositionItem | undefined => {
  const targetId = String(positionId).trim();
  if (!targetId) return undefined;

  return (
    state.positions.find((position) => String(position.id) === targetId) ??
    state.positionSnapshots[targetId] ??
    state.knownOpenPositions.find((position) => String(position.id) === targetId)
  );
};

// Coerces an unknown value to a positive finite number (> 0), or returns `undefined`.
const toPositiveNumberOption = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(num) && num > 0 ? num : undefined;
};

// Coerces an unknown value to any finite number (including 0 and negatives), or returns `undefined`.
const toFiniteNumberOption = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(num) ? num : undefined;
};

// Synthesizes a `ClosedPosition` record from a known open position and optional close details/DTO
// so the History screen can display the closed trade immediately before backend history indexing finishes.
const buildSynthesizedClosedPosition = (
  position: PositionItem | undefined,
  accountLogin?: string | number | null,
  details?: ClosedPositionRecordDetails,
  dto?: Record<string, unknown>,
): ClosedPosition | null => {
  // Require a known position with a valid resolved symbol.
  if (!position || !position.symbol || position.symbol === UNKNOWN_POSITION_SYMBOL) {
    return null;
  }

  // Require a positive numeric ticket ID.
  const ticket = Number(String(position.id ?? '').trim());
  if (!Number.isFinite(ticket) || ticket <= 0) {
    return null;
  }

  // Resolve open and close prices from explicit details, DTO fields, or last known current/open price.
  const priceOpen = toPositiveNumberOption(position.openPrice) ?? toPositiveNumberOption(dto?.price_open);
  const priceClose =
    toPositiveNumberOption(details?.closePrice) ??
    toPositiveNumberOption(dto?.price_close) ??
    toPositiveNumberOption(dto?.close_price) ??
    toPositiveNumberOption(dto?.closePrice) ??
    toPositiveNumberOption(dto?.price_current) ??
    toPositiveNumberOption(position.currentPrice) ??
    priceOpen;

  if (!priceOpen || !priceClose) {
    return null;
  }

  // Resolve open and close timestamps in Unix seconds, ensuring `closeTimeSeconds >= openTimeSeconds`.
  const nowSeconds = Math.floor(Date.now() / 1000);
  const openTimeSeconds = parsePositionOpenTimeSeconds(
    dto?.time_create ?? position.openTime,
    nowSeconds,
  );

  const dtoCloseTimeSeconds = parsePositionOpenTimeSeconds(
    dto?.time_close ?? dto?.time_update,
    0,
  );

  const rawCloseTimeSeconds =
    (typeof details?.closeTimeSeconds === 'number' && Number.isFinite(details.closeTimeSeconds) && details.closeTimeSeconds > 0
      ? Math.floor(details.closeTimeSeconds)
      : dtoCloseTimeSeconds > 0
        ? dtoCloseTimeSeconds
        : nowSeconds);

  const closeTimeSeconds = Math.max(openTimeSeconds, rawCloseTimeSeconds);

  // Resolve account login and realized profit, swap, and commission metrics.
  const loginNumber = Number(accountLogin ?? details?.accountLogin ?? resolveTradingLoginString()) || 0;
  const swap =
    toFiniteNumberOption(details?.swap) ??
    toFiniteNumberOption(dto?.swap) ??
    (Number(position.swap) || 0);

  const commission =
    toFiniteNumberOption(details?.commission) ??
    toFiniteNumberOption(dto?.commission) ??
    (Number(position.commission) || 0);

  // `position.pnl` already equals `grossProfit + position.swap + position.commission`
  // (`positionsMapper.ts`), so strip stored swap & commission when falling back to
  // `position.pnl` to avoid double-subtracting charges in History.
  const fallbackGrossProfit =
    (Number(position.pnl) || 0) -
    (Number(position.swap) || 0) -
    (Number(position.commission) || 0);

  const profit =
    toFiniteNumberOption(details?.profit) ??
    toFiniteNumberOption(dto?.profit) ??
    fallbackGrossProfit;

  return {
    ticket,
    account_login: loginNumber,
    symbol: position.symbol,
    side: position.side === 'sell' ? 'sell' : 'buy',
    volume: Number(position.volume) || 0,
    price_open: priceOpen,
    price_close: priceClose,
    profit,
    swap,
    commission,
    time_create: openTimeSeconds,
    time_update: closeTimeSeconds,
    time_close: closeTimeSeconds,
  };
};

// Prepends newly synthesized `ClosedPosition` entries ahead of existing ones, deduplicated by `ticket`.
const upsertRecentlyClosedPositions = (
  existing: ClosedPosition[],
  additions: ClosedPosition[],
): ClosedPosition[] => {
  if (additions.length === 0) {
    return existing;
  }

  const byTicket = new Map<number, ClosedPosition>();
  additions.forEach((closed) => {
    if (Number.isFinite(closed.ticket) && closed.ticket > 0) {
      byTicket.set(closed.ticket, closed);
    }
  });

  existing.forEach((closed) => {
    if (Number.isFinite(closed.ticket) && closed.ticket > 0 && !byTicket.has(closed.ticket)) {
      byTicket.set(closed.ticket, closed);
    }
  });

  return [...byTicket.values()].slice(0, MAX_RETAINED_SESSION_POSITIONS);
};

// Synthesizes a closing (`entry_out`) `Deal` alongside a synthesized `ClosedPosition`
// so History -> Deals shows the closed trade at 0ms before backend deal history catches up.
const buildSynthesizedClosedDeal = (
  closed: ClosedPosition | null,
  details?: ClosedPositionRecordDetails,
  dto?: Record<string, unknown>,
): Deal | null => {
  if (!closed || !Number.isFinite(closed.ticket) || closed.ticket <= 0) {
    return null;
  }

  const dealTicket =
    toPositiveNumberOption(details?.dealTicket) ??
    toPositiveNumberOption(dto?.deal_ticket) ??
    toPositiveNumberOption(dto?.dealTicket) ??
    closed.ticket;

  const orderTicket =
    toPositiveNumberOption(details?.orderTicket) ??
    toPositiveNumberOption(dto?.order_ticket) ??
    toPositiveNumberOption(dto?.orderTicket) ??
    0;

  const fee =
    toFiniteNumberOption(details?.fee) ??
    toFiniteNumberOption(dto?.fee) ??
    0;

  return {
    ticket: dealTicket,
    order_ticket: orderTicket,
    position_ticket: closed.ticket,
    account_login: closed.account_login,
    symbol: closed.symbol,
    action: closed.side === 'buy' ? 'deal_sell' : 'deal_buy',
    entry: 'entry_out',
    volume: closed.volume,
    price: closed.price_close ?? closed.price_open,
    profit: closed.profit,
    swap: closed.swap,
    commission: closed.commission ?? 0,
    fee,
    magic: closed.magic ?? 0,
    comment: closed.comment ?? '',
    time: closed.time_close ?? closed.time_update,
  };
};

// Prepends newly synthesized closing `Deal` entries ahead of existing ones, deduped by `position_ticket` + `entry_out`.
const upsertRecentlyClosedDeals = (
  existing: Deal[],
  additions: Deal[],
): Deal[] => {
  if (additions.length === 0) {
    return existing;
  }

  const getKey = (deal: Deal): string => {
    const posTicket =
      typeof deal.position_ticket === 'number' && Number.isFinite(deal.position_ticket) && deal.position_ticket > 0
        ? deal.position_ticket
        : null;
    if (posTicket !== null && deal.entry === 'entry_out') {
      return `pos:${posTicket}:out`;
    }

    return `ticket:${deal.ticket}`;
  };

  const byKey = new Map<string, Deal>();
  additions.forEach((deal) => {
    if (Number.isFinite(deal.ticket) && deal.ticket > 0) {
      byKey.set(getKey(deal), deal);
    }
  });

  existing.forEach((deal) => {
    const key = getKey(deal);
    if (Number.isFinite(deal.ticket) && deal.ticket > 0 && !byKey.has(key)) {
      byKey.set(key, deal);
    }
  });

  return [...byKey.values()].slice(0, MAX_RETAINED_SESSION_POSITIONS);
};

let deferPositionsUiNotificationsDepth = 0;
let positionsBurstCoalescer: BurstCoalescedSubscribeController | null = null;
type PositionsSubscriber = (state: PositionsState, prevState: PositionsState) => void;
const positionsSubscribers = new Set<PositionsSubscriber>();
let lastNotifiedPositionsState: PositionsState | null = null;
let getPositionsStateRef: (() => PositionsState) | null = null;

// Immediately flushes any pending burst-coalesced notification to all positions subscribers at 0ms.
export const flushPositionsSubscribersNow = (): void => {
  positionsBurstCoalescer?.reset();
  const currentState = getPositionsStateRef?.();
  if (!currentState) return;
  const prevState = lastNotifiedPositionsState ?? currentState;
  if (Object.is(currentState, prevState)) return;
  lastNotifiedPositionsState = currentState;
  for (const listener of [...positionsSubscribers]) {
    listener(currentState, prevState);
  }
};

// Wraps Zustand's `api.subscribe` before `createStore` hands `api` to React's `useSyncExternalStore`
// so `getState()` stays synchronous while live upsert renders coalesce off order settlement turns.
const installCoalescedPositionsSubscribe = (api: {
  getState: () => PositionsState;
  subscribe: (listener: (state: PositionsState, prevState: PositionsState) => void) => () => void;
}) => {
  getPositionsStateRef = api.getState;

  // Keep the live-tick SL/TP monitor synchronized synchronously (before burst coalescing)
  // whenever open positions or active login change.
  let lastSyncedPositionsRef: PositionItem[] | null = null;
  let lastSyncedLogin: string | null = null;
  api.subscribe((state) => {
    const login = state.lastFetchLogin ?? state.hydratedLogin ?? null;
    if (state.positions !== lastSyncedPositionsRef || login !== lastSyncedLogin) {
      lastSyncedPositionsRef = state.positions;
      lastSyncedLogin = login;
      readSlTpMonitorModule()?.syncSlTpMonitorWatchedPositions(state.positions, login);
    }
  });

  positionsBurstCoalescer = installBurstCoalescedSubscribe(api, {
    fallbackMs: 750,
    isDeferred: () => deferPositionsUiNotificationsDepth > 0,
  });

  const coalescedSubscribe = api.subscribe;
  api.subscribe = (listener) => {
    if (positionsSubscribers.size === 0) {
      lastNotifiedPositionsState = api.getState();
    }

    const trackedListener: PositionsSubscriber = (state, prevState) => {
      lastNotifiedPositionsState = state;
      listener(state, prevState);
    };

    positionsSubscribers.add(trackedListener);
    const unsubscribe = coalescedSubscribe(trackedListener);

    return () => {
      positionsSubscribers.delete(trackedListener);
      unsubscribe();
    };
  };
};

// Create the reactive Zustand store for open and recently closed positions.
export const usePositionsState = create<PositionsState>((set, get, api) => (
  installCoalescedPositionsSubscribe(api),
  {
  positions: [],
  positionSnapshots: {},
  knownOpenPositions: [],
  recentlyClosedPositions: [],
  recentlyClosedDeals: [],
  isLoading: false,
  lastFetchLogin: null,
  hydratedLogin: null,
  lastError: null,

  // UI: Replaces the open positions list (e.g. from a direct caller) and schedules a cache write.
  setPositions: (positions) => {
    const nextPositions = applyPartialCloseVolumeGuard(
      withoutOptimisticallyClosingPositions(dedupePositionsById(positions)),
    );
    const accountLogin = get().lastFetchLogin ?? get().hydratedLogin ?? resolveTradingLoginString();
    scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);
    set((state) => ({
      positions: nextPositions,
      knownOpenPositions: mergeKnownOpenPositions(state.knownOpenPositions, nextPositions),
    }));
  },

  // Clears all position state in memory.
  clearPositions: () =>
    set({
      positions: [],
      positionSnapshots: {},
      knownOpenPositions: [],
      recentlyClosedPositions: [],
      recentlyClosedDeals: [],
      isLoading: false,
      lastError: null,
      lastFetchLogin: null,
      hydratedLogin: null,
    }),

  // UI: Caches a copy of `position` in `positionSnapshots[id]` so Modify/Close Position screens render immediately.
  primePositionSnapshot: (position) =>
    set((state) => ({
      positionSnapshots: {
        ...state.positionSnapshots,
        [String(position.id)]: { ...position },
      },
      knownOpenPositions: mergeKnownOpenPositions(state.knownOpenPositions, [position]),
    })),

  // Clears a single primed ticket snapshot or all primed snapshots.
  clearPositionSnapshot: (positionId) =>
    set((state) => {
      if (positionId === undefined) {
        return { positionSnapshots: {} };
      }

      const nextSnapshots = { ...state.positionSnapshots };
      delete nextSnapshots[String(positionId)];

      return { positionSnapshots: nextSnapshots };
    }),

  // UI: Synthesizes and stores a `ClosedPosition` and closing `Deal` record so History shows a just-closed trade right away.
  recordClosedPosition: (position, details) =>
    set((state) => {
      const accountLogin =
        details?.accountLogin ?? state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      const closedRecord = buildSynthesizedClosedPosition(position, accountLogin, details);
      const closedDeal = buildSynthesizedClosedDeal(closedRecord, details);
      const stillOpen = state.positions.some((p) => String(p.id) === String(position.id));
      const knownOpenPositions = stillOpen
        ? state.knownOpenPositions
        : removeIdsFromKnownOpenPositions(state.knownOpenPositions, new Set([String(position.id)]));

      return {
        knownOpenPositions,
        recentlyClosedPositions: closedRecord
          ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, [closedRecord])
          : state.recentlyClosedPositions,
        recentlyClosedDeals: closedDeal
          ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, [closedDeal])
          : state.recentlyClosedDeals,
      };
    }),

  recordClosedPositionsBatch: (entries) =>
    set((state) => {
      if (!Array.isArray(entries) || entries.length === 0) {
        return {};
      }

      const accountLogin = state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      const closedRecords: ClosedPosition[] = [];
      const closedDeals: Deal[] = [];
      const closedIds = new Set<string>();
      for (const entry of entries) {
        closedIds.add(String(entry.position.id));
        const closedRecord = buildSynthesizedClosedPosition(
          entry.position,
          entry.details?.accountLogin ?? accountLogin,
          entry.details,
        );
        if (!closedRecord) {
          continue;
        }
        closedRecords.push(closedRecord);
        const closedDeal = buildSynthesizedClosedDeal(closedRecord, entry.details);
        if (closedDeal) {
          closedDeals.push(closedDeal);
        }
      }

      const openIds = new Set(state.positions.map((p) => String(p.id)));
      const removedIds = new Set([...closedIds].filter((id) => !openIds.has(id)));

      return {
        knownOpenPositions: removeIdsFromKnownOpenPositions(state.knownOpenPositions, removedIds),
        recentlyClosedPositions:
          closedRecords.length > 0
            ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, closedRecords)
            : state.recentlyClosedPositions,
        recentlyClosedDeals:
          closedDeals.length > 0
            ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, closedDeals)
            : state.recentlyClosedDeals,
      };
    }),

  // UI: Removes `positionId` from `positions` and `positionSnapshots`, synthesizing a closed record only if not already recorded.
  removePosition: (positionId) => {
    partialCloseVolumeGuardByPositionId.delete(String(positionId));
    set((state) => {
      const nextPositions = state.positions.filter((position) => String(position.id) !== String(positionId));
      const accountLogin = state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);
      const removedPosition = isPositionOptimisticallyClosing(positionId)
        ? findKnownPositionById(state, positionId)
        : undefined;

      const targetTicket = Number(String(positionId).trim());
      const alreadyRecorded =
        Number.isFinite(targetTicket) &&
        targetTicket > 0 &&
        state.recentlyClosedPositions.some((item) => item.ticket === targetTicket);

      const closedRecord = removedPosition && !alreadyRecorded
        ? buildSynthesizedClosedPosition(removedPosition, accountLogin)
        : null;
      const closedDeal = closedRecord
        ? buildSynthesizedClosedDeal(closedRecord)
        : null;

      return {
        positions: nextPositions,
        positionSnapshots: Object.fromEntries(
          Object.entries(state.positionSnapshots).filter(([id]) => id !== String(positionId)),
        ),
        knownOpenPositions: removeIdsFromKnownOpenPositions(state.knownOpenPositions, new Set([String(positionId)])),
        recentlyClosedPositions: closedRecord
          ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, [closedRecord])
          : state.recentlyClosedPositions,
        recentlyClosedDeals: closedDeal
          ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, [closedDeal])
          : state.recentlyClosedDeals,
      };
    });
    flushPositionsSubscribersNow();
  },

  // UI: Marks `positionId` as optimistically closing for 60s and removes it immediately from the Trade/Chart UI.
  beginOptimisticClose: (positionId) => {
    markPositionOptimisticallyClosing(positionId);
    get().removePosition(positionId);
  },

  // UI: Atomically marks and removes a batch of positions in one single Zustand update so
  // Close All / Close in Profit / Close in Loss clears the Trade list and Chart WebView instantaneously.
  beginOptimisticCloseBatch: (entries) => {
    if (!Array.isArray(entries) || entries.length === 0) return;

    const closedIds = new Set<string>();
    for (const entry of entries) {
      const normalizedId = String(entry.position.id);
      closedIds.add(normalizedId);
      markPositionOptimisticallyClosing(normalizedId);
    }

    set((state) => {
      const nextPositions = state.positions.filter(
        (position) => !closedIds.has(String(position.id)),
      );
      const fallbackLogin =
        state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      const accountLogin = entries[0]?.details?.accountLogin ?? fallbackLogin;
      scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);

      const synthesizedRecords: ClosedPosition[] = [];
      const synthesizedDeals: Deal[] = [];
      for (const entry of entries) {
        const record = buildSynthesizedClosedPosition(
          entry.position,
          entry.details?.accountLogin ?? fallbackLogin,
          entry.details,
        );
        if (record) {
          synthesizedRecords.push(record);
          const deal = buildSynthesizedClosedDeal(record, entry.details);
          if (deal) {
            synthesizedDeals.push(deal);
          }
        }
      }

      const nextSnapshots: Record<string, PositionItem> = {};
      for (const [id, snapshot] of Object.entries(state.positionSnapshots)) {
        if (!closedIds.has(id)) {
          nextSnapshots[id] = snapshot;
        }
      }

      return {
        positions: nextPositions,
        positionSnapshots: nextSnapshots,
        knownOpenPositions: removeIdsFromKnownOpenPositions(state.knownOpenPositions, closedIds),
        recentlyClosedPositions: synthesizedRecords.length > 0
          ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, synthesizedRecords)
          : state.recentlyClosedPositions,
        recentlyClosedDeals: synthesizedDeals.length > 0
          ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, synthesizedDeals)
          : state.recentlyClosedDeals,
      };
    });
    flushPositionsSubscribersNow();
  },

  // Refreshes the 60s suppression window and ensures `positionId` is removed after close confirmation.
  finishOptimisticClose: (positionId) => {
    markPositionOptimisticallyClosing(positionId);
    get().removePosition(positionId);
  },

  // Refreshes the 60s suppression window for a batch of closed tickets in one pass and skips
  // Zustand `set()` completely when every ticket was already removed by `beginOptimisticCloseBatch`.
  finishOptimisticCloseBatch: (positionIds) => {
    if (!Array.isArray(positionIds) || positionIds.length === 0) return;
    const closedIds = new Set<string>();
    for (const positionId of positionIds) {
      const normalizedId = String(positionId);
      closedIds.add(normalizedId);
      markPositionOptimisticallyClosing(normalizedId);
    }

    const current = get();
    const stillPresentInPositions = current.positions.some((p) => closedIds.has(String(p.id)));
    const stillPresentInSnapshots = Object.keys(current.positionSnapshots).some((id) => closedIds.has(id));
    if (!stillPresentInPositions && !stillPresentInSnapshots) {
      return;
    }

    set((state) => {
      const nextPositions = state.positions.filter(
        (position) => !closedIds.has(String(position.id)),
      );
      const accountLogin = state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);
      const nextSnapshots: Record<string, PositionItem> = {};
      for (const [id, snapshot] of Object.entries(state.positionSnapshots)) {
        if (!closedIds.has(id)) {
          nextSnapshots[id] = snapshot;
        }
      }
      return {
        positions: nextPositions,
        positionSnapshots: nextSnapshots,
      };
    });
    flushPositionsSubscribersNow();
  },

  // UI: Clears optimistic-close suppression and puts `position` back into the open list if the close request failed.
  rollbackOptimisticClose: (position) => {
    clearPositionOptimisticallyClosing(position.id);
    set((state) => {
      const restoredPositions = sortPositionsNewestFirst(dedupePositionsById([
        position,
        ...state.positions.filter((item) => String(item.id) !== String(position.id)),
      ]));

      const accountLogin = state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      scheduleOpenPositionsCacheWrite(accountLogin, restoredPositions);
      const rolledBackTicket = Number(String(position.id ?? '').trim());

      return {
        positions: restoredPositions,
        positionSnapshots: {
          ...state.positionSnapshots,
          [String(position.id)]: { ...position },
        },
        knownOpenPositions: mergeKnownOpenPositions(state.knownOpenPositions, [position]),
        recentlyClosedPositions: Number.isFinite(rolledBackTicket)
          ? state.recentlyClosedPositions.filter((item) => item.ticket !== rolledBackTicket)
          : state.recentlyClosedPositions,
        recentlyClosedDeals: Number.isFinite(rolledBackTicket)
          ? state.recentlyClosedDeals.filter(
              (deal) => deal.position_ticket !== rolledBackTicket && deal.ticket !== rolledBackTicket,
            )
          : state.recentlyClosedDeals,
      };
    });
    flushPositionsSubscribersNow();
  },

  // UI: Shrinks one position to `remainingVolume` after a broker-confirmed partial close.
  //
  // Margin shrinks in the same proportion as volume, and the reduced volume is written
  // to the open list, the primed snapshot, and the session-known list in one update so
  // the Trade row, Chart lines, and a reopened dialog all agree at once. A 15-second
  // guard (see `applyPartialCloseVolumeGuard`) stops a lagging poll snapshot that still
  // carries the old larger volume from undoing the shrink before the broker catches up.
  // The freed-margin balance update stays in the runtime deps layer, which owns the
  // live-account store, so this file never imports that store.
  commitPartialPositionClose: (positionId, remainingVolume) => {
    if (!Number.isFinite(remainingVolume) || remainingVolume <= 0) {
      return;
    }

    const key = String(positionId);
    const current = get();
    const source =
      current.positions.find((position) => String(position.id) === key) ??
      current.positionSnapshots[key] ??
      current.knownOpenPositions.find((position) => String(position.id) === key);
    if (!source) {
      return;
    }

    const nextMargin =
      typeof source.margin === 'number' && Number.isFinite(source.margin) && source.volume > 0
        ? source.margin * (remainingVolume / source.volume)
        : source.margin;
    const now = Date.now();

    if (partialCloseVolumeGuardByPositionId.size > 32) pruneExpiredPositionGuards(now);
    partialCloseVolumeGuardByPositionId.set(key, {
      volume: remainingVolume,
      untilMs: now + PARTIAL_CLOSE_VOLUME_GUARD_MS,
    });

    const patchPositionVolume = (position: PositionItem): PositionItem =>
      String(position.id) === key
        ? {
            ...position,
            volume: remainingVolume,
            ...(nextMargin !== undefined ? { margin: nextMargin } : {}),
            clientModifiedAt: now,
          }
        : position;

    const nextPositions = current.positions.map(patchPositionVolume);
    const accountLogin = current.lastFetchLogin ?? current.hydratedLogin ?? resolveTradingLoginString();
    scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);

    set({
      positions: nextPositions,
      positionSnapshots: current.positionSnapshots[key]
        ? {
            ...current.positionSnapshots,
            [key]: patchPositionVolume(current.positionSnapshots[key]),
          }
        : current.positionSnapshots,
      knownOpenPositions: current.knownOpenPositions.map(patchPositionVolume),
    });
    flushPositionsSubscribersNow();
  },

  // UI: Writes confirmed SL/TP levels onto one open position right away.
  //
  // A level of 0 (or less) means "no stop set", so it is stored as `undefined`. Only the
  // fields present in `patch` change; a missing field keeps its current level. The open
  // list and the primed snapshot are updated together so the row badges and a reopened
  // dialog show the saved levels without waiting for the next poll.
  patchPositionProtection: (positionId, patch) => {
    if (patch.sl === undefined && patch.tp === undefined) {
      return;
    }

    const key = String(positionId);
    const current = get();
    const source =
      current.positions.find((position) => String(position.id) === key) ??
      current.positionSnapshots[key];
    if (!source) {
      return;
    }

    const now = Date.now();
    const patchProtection = (position: PositionItem): PositionItem =>
      String(position.id) === key
        ? {
            ...position,
            ...(patch.sl !== undefined ? { sl: patch.sl > 0 ? patch.sl : undefined } : {}),
            ...(patch.tp !== undefined ? { tp: patch.tp > 0 ? patch.tp : undefined } : {}),
            clientModifiedAt: now,
          }
        : position;

    const nextPositions = current.positions.map(patchProtection);
    const accountLogin = current.lastFetchLogin ?? current.hydratedLogin ?? resolveTradingLoginString();
    scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);

    set({
      positions: nextPositions,
      positionSnapshots: current.positionSnapshots[key]
        ? {
            ...current.positionSnapshots,
            [key]: patchProtection(current.positionSnapshots[key]),
          }
        : current.positionSnapshots,
    });
    flushPositionsSubscribersNow();
  },

  // UI: Merges an array of position DTOs into the store, invalidating history queries and synthesizing closed rows for any removed tickets.
  applyPositionsSnapshot: (dtos, accountLogin, options) =>
    set((state) => {
      const incomingDtos = Array.isArray(dtos)
        ? dtos.filter((dto) => !isPositionOptimisticallyClosing(resolvePositionId(dto)))
        : [];

      const nextPositions = applyPartialCloseVolumeGuard(
        withoutOptimisticallyClosingPositions(
          buildMergedPositions(state.positions, incomingDtos, options),
        ),
      );

      const terminalPositionIds = new Set(
        incomingDtos
          .filter(isTerminalPositionUpdate)
          .map(resolvePositionId)
          .filter((id): id is string => Boolean(id)),
      );

      const isAuthoritative = options?.preserveMissingExisting !== true;
      const nextPositionIds = new Set(nextPositions.map((position) => String(position.id)));
      const removedPositionIds = new Set(terminalPositionIds);
      if (isAuthoritative) {
        for (const position of state.positions) {
          const id = String(position.id);
          if (!nextPositionIds.has(id)) {
            removedPositionIds.add(id);
          }
        }
      }

      for (const id of [...removedPositionIds]) {
        if (isPositionOptimisticallyClosing(id)) {
          removedPositionIds.delete(id);
        }
      }

      if (removedPositionIds.size > 0) {
        void invalidateCurrentSessionQueryRoots(appQueryClient, [
          'positionHistory',
          'accountDeals',
          'deals',
          'accountSummary',
        ]);
      }

      const nextLogin = accountLogin ?? state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
      const loginChanged = nextLogin
        ? shouldClearPositionsForLoginSwitch(
            state.lastFetchLogin ?? state.hydratedLogin,
            nextLogin,
          )
        : false;

      const synthesizedClosed: ClosedPosition[] = [];
      const synthesizedDeals: Deal[] = [];
      if (!loginChanged && removedPositionIds.size > 0) {
        removedPositionIds.forEach((id) => {
          const knownPosition = findKnownPositionById(state, id);
          const matchingDto = incomingDtos.find((dto) => resolvePositionId(dto) === id);
          const dtoObj = matchingDto && typeof matchingDto === 'object' ? (matchingDto as Record<string, unknown>) : undefined;
          const closedRecord = buildSynthesizedClosedPosition(
            knownPosition,
            nextLogin,
            undefined,
            dtoObj,
          );

          if (closedRecord) {
            synthesizedClosed.push(closedRecord);
            const closedDeal = buildSynthesizedClosedDeal(closedRecord, undefined, dtoObj);
            if (closedDeal) {
              synthesizedDeals.push(closedDeal);
            }
          }
        });
      }

      terminalPositionIds.forEach(markPositionOptimisticallyClosing);

      const nextPositionSnapshots = removedPositionIds.size > 0
        ? Object.fromEntries(
          Object.entries(state.positionSnapshots).filter(([id]) => !removedPositionIds.has(id)),
        )
        : state.positionSnapshots;
      const nextKnownOpenPositions = mergeKnownOpenPositions(
        loginChanged ? [] : removeIdsFromKnownOpenPositions(state.knownOpenPositions, removedPositionIds),
        nextPositions,
      );
      const nextRecentlyClosedPositions = loginChanged
        ? []
        : upsertRecentlyClosedPositions(state.recentlyClosedPositions, synthesizedClosed);
      const nextRecentlyClosedDeals = loginChanged
        ? []
        : upsertRecentlyClosedDeals(state.recentlyClosedDeals, synthesizedDeals);
      const nextLastFetchLogin = accountLogin ?? state.lastFetchLogin;
      const nextHydratedLogin = accountLogin ?? state.hydratedLogin;

      if (
        !loginChanged &&
        nextPositions === state.positions &&
        nextPositionSnapshots === state.positionSnapshots &&
        nextKnownOpenPositions === state.knownOpenPositions &&
        nextRecentlyClosedPositions === state.recentlyClosedPositions &&
        nextRecentlyClosedDeals === state.recentlyClosedDeals &&
        nextLastFetchLogin === state.lastFetchLogin &&
        nextHydratedLogin === state.hydratedLogin &&
        state.lastError === null
      ) {
        return state;
      }

      scheduleOpenPositionsCacheWrite(nextLogin, nextPositions);

      return {
        positions: nextPositions,
        positionSnapshots: nextPositionSnapshots,
        knownOpenPositions: nextKnownOpenPositions,
        recentlyClosedPositions: nextRecentlyClosedPositions,
        recentlyClosedDeals: nextRecentlyClosedDeals,
        lastFetchLogin: nextLastFetchLogin,
        hydratedLogin: nextHydratedLogin,
        lastError: null,
      };
    }),

  // UI: Reconciles a single ticket's state (e.g. after Modify Position SL/TP PUT) without disturbing other open positions.
  applyPositionReconciliation: (positionId, dto, accountLogin) => {
    let removedTerminalPosition = false;
    set((state) => {
      const targetId = String(positionId).trim();
      if (!targetId) {
        return {};
      }

      if (isPositionOptimisticallyClosing(targetId)) {
        return {};
      }

      if (dto && resolvePositionId(dto) !== targetId) {
        // The coordinator must never let one ticket write another ticket.
        return {};
      }

      const existingIndex = state.positions.findIndex(
        (position) => String(position.id) === targetId,
      );

      const nextLogin =
        accountLogin ??
        state.lastFetchLogin ??
        state.hydratedLogin ??
        resolveTradingLoginString();

      if (!dto || isTerminalPositionUpdate(dto)) {
        // Tombstone confirmed-closed tickets so stale WS/REST batches cannot resurrect them.
        markPositionOptimisticallyClosing(targetId);

        const hasPrimedSnapshot = Object.prototype.hasOwnProperty.call(
          state.positionSnapshots,
          targetId,
        );

        if (existingIndex < 0 && !hasPrimedSnapshot) {
          return {
            lastFetchLogin: accountLogin ?? state.lastFetchLogin,
            hydratedLogin: accountLogin ?? state.hydratedLogin,
            lastError: null,
          };
        }

        const nextPositions = state.positions.filter(
          (position) => String(position.id) !== targetId,
        );

        if (existingIndex >= 0) {
          removedTerminalPosition = true;
          scheduleOpenPositionsCacheWrite(nextLogin, nextPositions);
          void invalidateCurrentSessionQueryRoots(appQueryClient, [
            'positionHistory',
            'accountDeals',
            'deals',
            'accountSummary',
          ]);
        }

        const knownPosition = findKnownPositionById(state, targetId);
        const closedRecord = buildSynthesizedClosedPosition(
          knownPosition,
          nextLogin,
          undefined,
          dto,
        );
        const closedDeal = buildSynthesizedClosedDeal(closedRecord, undefined, dto);

        return {
          positions: nextPositions,
          positionSnapshots: Object.fromEntries(
            Object.entries(state.positionSnapshots).filter(([id]) => id !== targetId),
          ),
          knownOpenPositions: removeIdsFromKnownOpenPositions(state.knownOpenPositions, new Set([targetId])),
          recentlyClosedPositions: closedRecord
            ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, [closedRecord])
            : state.recentlyClosedPositions,
          recentlyClosedDeals: closedDeal
            ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, [closedDeal])
            : state.recentlyClosedDeals,
          lastFetchLogin: accountLogin ?? state.lastFetchLogin,
          hydratedLogin: accountLogin ?? state.hydratedLogin,
          lastError: null,
        };
      }

      const existing = existingIndex >= 0 ? state.positions[existingIndex] : undefined;
      const reconciled = mapPositionToItem(
        dto,
        existing,
        { preserveMissingProtection: false },
      );

      if (
        String(reconciled.id) !== targetId ||
        reconciled.symbol === UNKNOWN_POSITION_SYMBOL
      ) {
        return {};
      }

      const nextPositions = [...state.positions];
      if (existingIndex >= 0) {
        nextPositions[existingIndex] = reconciled;
      } else {
        nextPositions.push(reconciled);
      }

      const normalizedPositions = sortPositionsNewestFirst(
        dedupePositionsById(nextPositions),
      );

      scheduleOpenPositionsCacheWrite(nextLogin, normalizedPositions);

      return {
        positions: normalizedPositions,
        knownOpenPositions: mergeKnownOpenPositions(state.knownOpenPositions, [reconciled]),
        lastFetchLogin: accountLogin ?? state.lastFetchLogin,
        hydratedLogin: accountLogin ?? state.hydratedLogin,
        lastError: null,
      };
    });

    if (removedTerminalPosition) {
      flushPositionsSubscribersNow();
    }
  },

  // UI: Incrementally inserts, updates, or closes a single position from a live WebSocket event or optimistic trade.
  upsertPosition: (dto: any) => {
    const shouldDeferUiNotify = !isTerminalPositionUpdate(dto);
    if (shouldDeferUiNotify) {
      deferPositionsUiNotificationsDepth += 1;
    }

    try {
      set((state) => {
        if (isPositionOptimisticallyClosing(resolvePositionId(dto))) {
          return {};
        }

        const accountLogin = state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString();
        if (isTerminalPositionUpdate(dto)) {
          const terminalId = resolvePositionId(dto);
          if (terminalId) markPositionOptimisticallyClosing(terminalId);
          invalidatePendingPositionsReads();

          // A position was closed (SL/TP hit, server-side close, etc.).
          // Invalidate history even if the open event was never observed. This
          // lets an exact terminal ticket clear an awaiting Chart SL/TP draft
          // instead of waiting for the normal history polling interval.
          void invalidateCurrentSessionQueryRoots(appQueryClient, [
            'positionHistory',
            'accountDeals',
            'deals',
            'accountSummary',
          ]);

          const existing = findExistingPosition(state.positions, dto);
          if (!existing) {
            return {};
          }

          const nextPositions = state.positions.filter((position) => position.id !== existing.id);
          scheduleOpenPositionsCacheWrite(accountLogin, nextPositions);
          const dtoObj = dto && typeof dto === 'object' ? (dto as Record<string, unknown>) : undefined;
          const closedRecord = buildSynthesizedClosedPosition(
            existing,
            accountLogin,
            undefined,
            dtoObj,
          );
          const closedDeal = buildSynthesizedClosedDeal(closedRecord, undefined, dtoObj);

          return {
            positions: nextPositions,
            positionSnapshots: Object.fromEntries(
              Object.entries(state.positionSnapshots).filter(([id]) => id !== String(existing.id)),
            ),
            knownOpenPositions: removeIdsFromKnownOpenPositions(state.knownOpenPositions, new Set([String(existing.id)])),
            recentlyClosedPositions: closedRecord
              ? upsertRecentlyClosedPositions(state.recentlyClosedPositions, [closedRecord])
              : state.recentlyClosedPositions,
            recentlyClosedDeals: closedDeal
              ? upsertRecentlyClosedDeals(state.recentlyClosedDeals, [closedDeal])
              : state.recentlyClosedDeals,
          };
        }

        const existing = findExistingPosition(state.positions, dto);
        const newItem = mapPositionToItem(dto, existing);
        if (!existing || existing.volume !== newItem.volume || existing.side !== newItem.side
          || existing.openPrice !== newItem.openPrice || existing.sl !== newItem.sl || existing.tp !== newItem.tp) {
          invalidatePendingPositionsReads();
        }

        if (!existing && newItem.symbol === UNKNOWN_POSITION_SYMBOL) {
          return {};
        }

        const source = dto && typeof dto === 'object' ? (dto as Record<string, unknown>) : {};
        const incomingClientCreatedAt =
          typeof source.clientCreatedAt === 'number' && Number.isFinite(source.clientCreatedAt)
            ? source.clientCreatedAt
            : undefined;

        // When the ticket already exists with a broker-confirmed openTime/state (e.g., WS
        // `position.opened` arrived before `0x39`), keep its authoritative openTime and converged
        // state instead of overwriting with a local fallback timestamp or un-converging it.
        if (incomingClientCreatedAt !== undefined && existing) {
          if (existing.openTime) {
            newItem.openTime = existing.openTime;
          }

          if (existing.clientCreatedAt !== undefined) {
            newItem.clientCreatedAt = incomingClientCreatedAt;
          } else {
            delete newItem.clientCreatedAt;
          }
        } else if (incomingClientCreatedAt !== undefined) {
          newItem.clientCreatedAt = incomingClientCreatedAt;
        } else if (existing?.clientCreatedAt !== undefined) {
          // upsertPosition is an incremental websocket/optimistic writer. Keep
          // the convergence marker until an authoritative snapshot confirms the
          // ticket; dropping it here lets a stale empty REST read blink the row.
          newItem.clientCreatedAt = existing.clientCreatedAt;
        } else {
          delete newItem.clientCreatedAt;
        }

        newItem.clientModifiedAt = existing?.clientModifiedAt;

        // A just-confirmed partial close wins over a lagging live update that still
        // carries the old larger volume (see `applyPartialCloseVolumeGuard`).
        const guardedItem = applyPartialCloseVolumeGuard([newItem])[0];
        if (guardedItem !== newItem) {
          newItem.volume = guardedItem.volume;
          newItem.margin = guardedItem.margin;
        }

        const existsIdx = state.positions.findIndex((position) => position.id === newItem.id);
        const nextKnownOpenPositions = mergeKnownOpenPositions(state.knownOpenPositions, [newItem]);
        const nextLastFetchLogin = accountLogin ? (state.lastFetchLogin ?? accountLogin) : state.lastFetchLogin;
        const nextHydratedLogin = accountLogin ? (state.hydratedLogin ?? accountLogin) : state.hydratedLogin;

        if (
          existsIdx >= 0 &&
          existing &&
          state.positions[existsIdx] === existing &&
          arePositionItemsShallowEqual(existing, newItem)
        ) {
          if (
            nextKnownOpenPositions === state.knownOpenPositions &&
            nextLastFetchLogin === state.lastFetchLogin &&
            nextHydratedLogin === state.hydratedLogin
          ) {
            return {};
          }

          return {
            ...(nextKnownOpenPositions !== state.knownOpenPositions
              ? { knownOpenPositions: nextKnownOpenPositions }
              : {}),
            ...(nextLastFetchLogin !== state.lastFetchLogin
              ? { lastFetchLogin: nextLastFetchLogin }
              : {}),
            ...(nextHydratedLogin !== state.hydratedLogin
              ? { hydratedLogin: nextHydratedLogin }
              : {}),
          };
        }

        const nextPositions = [...state.positions];

        if (existsIdx >= 0) {
          nextPositions[existsIdx] = newItem;
        } else {
          nextPositions.unshift(newItem);
        }

        const canSkipResort =
          existsIdx >= 0 &&
          existing &&
          state.positions[existsIdx] === existing &&
          existing.openTime === newItem.openTime;

        const sortedPositions = canSkipResort
          ? nextPositions
          : dedupePositionsById(nextPositions).sort(
              (a, b) => comparePositionsNewestFirst(a, b, parseOpenTimeMs(a), parseOpenTimeMs(b)),
            );

        const cacheSignificantChanged =
          !existing ||
          existing.symbol !== newItem.symbol ||
          existing.side !== newItem.side ||
          existing.volume !== newItem.volume ||
          existing.openPrice !== newItem.openPrice ||
          existing.swap !== newItem.swap ||
          existing.commission !== newItem.commission ||
          existing.openTime !== newItem.openTime ||
          existing.sl !== newItem.sl ||
          existing.tp !== newItem.tp ||
          existing.pnlReported !== newItem.pnlReported ||
          existing.clientCreatedAt !== newItem.clientCreatedAt ||
          existing.clientModifiedAt !== newItem.clientModifiedAt;

        if (cacheSignificantChanged) {
          scheduleOpenPositionsCacheWrite(accountLogin, sortedPositions);
        }

        return {
          positions: sortedPositions,
          ...(nextKnownOpenPositions !== state.knownOpenPositions
            ? { knownOpenPositions: nextKnownOpenPositions }
            : {}),
          ...(nextLastFetchLogin !== state.lastFetchLogin
            ? { lastFetchLogin: nextLastFetchLogin }
            : {}),
          ...(nextHydratedLogin !== state.hydratedLogin
            ? { hydratedLogin: nextHydratedLogin }
            : {}),
        };
      });
    } finally {
      if (shouldDeferUiNotify) {
        deferPositionsUiNotificationsDepth = Math.max(0, deferPositionsUiNotificationsDepth - 1);
      }
    }
  },

  // UI: Hydrates open positions from AsyncStorage for `accountLogin` so the Trade screen renders cached rows immediately.
  hydrateCachedPositions: async (accountLogin: string) => {
    const normalizedLogin = String(accountLogin ?? '').trim();
    if (!normalizedLogin) {
      return;
    }

    const cacheScope = capturePositionsCacheScope(normalizedLogin);
    if (!cacheScope) {
      return;
    }

    // Guard before the async cache read: if the app already knows a different
    // account is active, never hydrate rows from the requested login.
    const activeLogin = resolveTradingLoginString();
    if (activeLogin && activeLogin !== normalizedLogin) {
      return;
    }

    const state = get();
    if (state.hydratedLogin === normalizedLogin && state.lastFetchLogin === normalizedLogin) {
      return;
    }

    const cachedPositions = await readCachedOpenPositions(cacheScope);
    if (!isPositionsCacheScopeCurrent(cacheScope)) {
      return;
    }

    set((latestState) => {
      // Guard again after AsyncStorage returns. The active account may have
      // changed while the cache read was in flight.
      const latestActiveLogin = resolveTradingLoginString();
      if (
        !isPositionsCacheScopeCurrent(cacheScope) ||
        (latestActiveLogin && latestActiveLogin !== normalizedLogin)
      ) {
        return {};
      }

      if (latestState.hydratedLogin === normalizedLogin && latestState.lastFetchLogin === normalizedLogin) {
        return {};
      }

      const loginChanged = shouldClearPositionsForLoginSwitch(
        latestState.lastFetchLogin ?? latestState.hydratedLogin,
        normalizedLogin,
      );

      const nextPositions = loginChanged
        ? cachedPositions
        : dedupePositionsById([...latestState.positions, ...cachedPositions]);

      const sanitizedPositions = withoutOptimisticallyClosingPositions(nextPositions);

      // This is only a device-cache hydrate. The focused refresh still asks the
      // backend, but the Trade screen does not have to flash a fake empty state.
      // For the same account we merge cache + memory; for a real account switch
      // we replace old-account rows so stale trades are not shown.
      return {
        positions: sanitizedPositions,
        positionSnapshots: loginChanged ? {} : latestState.positionSnapshots,
        knownOpenPositions: mergeKnownOpenPositions(
          loginChanged ? [] : latestState.knownOpenPositions,
          sanitizedPositions,
        ),
        recentlyClosedPositions: loginChanged ? [] : latestState.recentlyClosedPositions,
        recentlyClosedDeals: loginChanged ? [] : latestState.recentlyClosedDeals,
        lastFetchLogin: loginChanged ? normalizedLogin : latestState.lastFetchLogin ?? normalizedLogin,
        hydratedLogin: normalizedLogin,
        lastError: loginChanged ? null : latestState.lastError,
      };
    });
  },

  // UI: Fetches authoritative open positions from the broker REST API, coalescing concurrent calls per login.
  refreshPositions: async (accountLogin: string) => {
    const normalizedLogin = String(accountLogin ?? '').trim();
    if (!normalizedLogin) {
      return;
    }

    const existingInFlight = positionsRefreshInFlightByLogin.get(normalizedLogin);
    if (existingInFlight) {
      // Another refresh is already talking to the broker for this login. Wait for
      // it, then run one more pass so post-trade / SL-TP crossing callers still sync
      // after that in-flight response (which may have raced the broker commit).
      pendingPositionsRefreshLogins.add(normalizedLogin);
      await existingInFlight;
      if (!pendingPositionsRefreshLogins.has(normalizedLogin)) {
        // The in-flight finally already consumed the pending flag and scheduled
        // (or completed) the follow-up refresh.
        return;
      }

      pendingPositionsRefreshLogins.delete(normalizedLogin);

      return get().refreshPositions(normalizedLogin);
    }

    const cacheScope = capturePositionsCacheScope(normalizedLogin);
    if (!cacheScope) {
      warnPositionsStateDiagnostic(
        '[PositionsState] refreshPositions skipped: no matching active broker session for login',
        normalizedLogin,
      );

      return;
    }

    const runRefresh = async () => {
      // Skip background REST polling while market orders are actively in flight; the
      // coalesced order reconciliation coordinator owns the trailing snapshot read.
      if (hasProtectedPositionsMutation() && get().hydratedLogin === normalizedLogin) {
        return;
      }

      const rateLimitUntilMs = positionsRateLimitUntilByNamespace.get(cacheScope.cacheNamespace) ?? 0;
      if (rateLimitUntilMs > Date.now()) {
        if (get().hydratedLogin !== normalizedLogin) {
          const cachedPositions = await readCachedOpenPositions(cacheScope);
          if (!isPositionsCacheScopeCurrent(cacheScope)) {
            return;
          }

          set((latestState) => ({
            ...(isPositionsCacheScopeCurrent(cacheScope)
              ? {
                   positions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                    ? cachedPositions
                    : dedupePositionsById([...latestState.positions, ...cachedPositions]),
                  knownOpenPositions: mergeKnownOpenPositions(
                    shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                      ? []
                      : latestState.knownOpenPositions,
                    cachedPositions,
                  ),
                  recentlyClosedPositions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                    ? []
                    : latestState.recentlyClosedPositions,
                  recentlyClosedDeals: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                    ? []
                    : latestState.recentlyClosedDeals,
                  lastFetchLogin: normalizedLogin,
                  hydratedLogin: normalizedLogin,
                }
              : {}),
          }));
        }

        return;
      }

      set((latestState) =>
        isPositionsCacheScopeCurrent(cacheScope)
          ? {
              isLoading: true,
              lastFetchLogin: normalizedLogin,
              lastError: null,

              // Drop old-account positions immediately so the chart never keeps
              // drawing stale trades while a new account fetch is in flight.
              positions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? []
                : latestState.positions,
              positionSnapshots: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? {}
                : latestState.positionSnapshots,
              knownOpenPositions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? []
                : latestState.knownOpenPositions,
              recentlyClosedPositions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? []
                : latestState.recentlyClosedPositions,
              recentlyClosedDeals: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? []
                : latestState.recentlyClosedDeals,
              hydratedLogin: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                ? null
                : latestState.hydratedLogin,
            }
          : {},
      );

      if (get().hydratedLogin !== normalizedLogin) {
        const cachedPositions = await readCachedOpenPositions(cacheScope);
        if (isPositionsCacheScopeCurrent(cacheScope)) {
          set((latestState) => ({
            ...(isPositionsCacheScopeCurrent(cacheScope)
              ? {
                  positions: shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                    ? cachedPositions
                    : dedupePositionsById([...latestState.positions, ...cachedPositions]),
                  knownOpenPositions: mergeKnownOpenPositions(
                    shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)
                      ? []
                      : latestState.knownOpenPositions,
                    cachedPositions,
                  ),
                  hydratedLogin: normalizedLogin,
                }
              : {}),
          }));
        }
      }

      try {
        if (!isPositionsCacheScopeCurrent(cacheScope)) {
          return;
        }

        const login = parseInt(normalizedLogin, 10);
        if (Number.isNaN(login)) {
          warnPositionsStateDiagnostic('[PositionsState] Invalid account login:', normalizedLogin);
          if (isPositionsCacheScopeCurrent(cacheScope)) {
            set({
              isLoading: false,
              lastError: createFrontendTradingError(
                'Account Error',
                `The app could not resolve a valid trading account login from local state: ${normalizedLogin}.`,
              ),
            });
          }

          return;
        }

        if (hasProtectedPositionsMutation()) {
          if (isPositionsCacheScopeCurrent(cacheScope)) {
            set({ isLoading: false });
          }

          return;
        }

        const mutationBarrierSnapshot = capturePositionsMutationBarrier();
        if (!hasRecentAccountSummarySync(normalizedLogin)) {
          void getAccountSummary(normalizedLogin).catch(() => undefined);
        }

        // Contract v3: GET /positions/{login} returns ALL open positions; no
        // limit/offset paging (the old limit=50 default hid positions).
        const data = await positionsApi.getPositions(login);
        if (!isPositionsCacheScopeCurrent(cacheScope)) {
          return;
        }

        if (!canCommitUncoordinatedPositionsRead(mutationBarrierSnapshot)) {
          // The shared Modify Position coordinator owns the authoritative read
          // while its PUT/reconciliation job is active. A poll that overlapped
          // that job must never commit later and roll the eligible snapshot
          // backward. Queue one follow-up pass once no protected mutation is in
          // flight so an SL/TP hit right after modifying SL/TP is not stuck for 30s.
          set({ isLoading: false });
          if (!hasProtectedPositionsMutation() && !barrierRetryQueuedByLogin.has(normalizedLogin)) {
            barrierRetryQueuedByLogin.add(normalizedLogin);
            pendingPositionsRefreshLogins.add(normalizedLogin);
          }
          return;
        }
        barrierRetryQueuedByLogin.delete(normalizedLogin);

        let positionsArray: Position[];
        if (Array.isArray(data)) {
          positionsArray = data;
        } else if (data && typeof data === 'object') {
          const wrapped = data as any;
          if (Array.isArray(wrapped.data)) {
            positionsArray = wrapped.data;
          } else if (Array.isArray(wrapped.positions)) {
            positionsArray = wrapped.positions;
          } else if (Array.isArray(wrapped.items)) {
            positionsArray = wrapped.items;
          } else if (Array.isArray(wrapped.result)) {
            positionsArray = wrapped.result;
          } else {
            const arrVal = Object.values(wrapped).find(Array.isArray);
            if (arrVal) {
              positionsArray = arrVal as Position[];
            } else if (wrapped.ticket || wrapped.id) {
              positionsArray = [wrapped];
            } else {
              const vals = Object.values(wrapped);
              if (vals.length > 0 && typeof vals[0] === 'object' && (vals[0] as any).ticket) {
                positionsArray = vals as Position[];
              } else {
                positionsArray = [];
              }
            }
          }
        } else {
          positionsArray = [];
          warnPositionsStateDiagnostic('[PositionsState] Unexpected response shape:', typeof data);
        }

        logPositionsStateDiagnostic(
          '[PositionsState] Fetched',
          positionsArray.length,
          'open positions for login',
          login,
        );

        const bypassOptimisticPreserveIds =
          pendingBypassOptimisticPreserveIdsByLogin.get(normalizedLogin);
        if (bypassOptimisticPreserveIds) {
          pendingBypassOptimisticPreserveIdsByLogin.delete(normalizedLogin);
        }

        let disappearedCount = 0;

        set((latestState) => {
          if (!isPositionsCacheScopeCurrent(cacheScope)) {
            return {};
          }

          const nextPositions = applyPartialCloseVolumeGuard(
            withoutOptimisticallyClosingPositions(
              buildMergedPositions(latestState.positions, positionsArray),
            ),
          );

          const effectiveNextPositions =
            bypassOptimisticPreserveIds && bypassOptimisticPreserveIds.size > 0
              ? (() => {
                  const serverLiveIds = new Set(
                    positionsArray
                      .filter((dto) => !isTerminalPositionUpdate(dto))
                      .map(resolvePositionId)
                      .filter((id): id is string => Boolean(id)),
                  );
                  return nextPositions.filter((position) => {
                    const id = String(position.id);
                    return !(bypassOptimisticPreserveIds.has(id) && !serverLiveIds.has(id));
                  });
                })()
              : nextPositions;

          const nextPositionIds = new Set(effectiveNextPositions.map((position) => String(position.id)));
          const disappearedOpenPositions = latestState.positions.filter(
            (position) => !nextPositionIds.has(String(position.id)),
          );
          disappearedCount = disappearedOpenPositions.length;

          if (disappearedOpenPositions.length > 0) {
            if (bypassOptimisticPreserveIds && bypassOptimisticPreserveIds.size > 0) {
              for (const position of disappearedOpenPositions) {
                const posId = String(position.id);
                if (bypassOptimisticPreserveIds.has(posId)) {
                  markPositionOptimisticallyClosing(posId);
                }
              }
            }
            void invalidateCurrentSessionQueryRoots(appQueryClient, [
              'positionHistory',
              'accountDeals',
              'deals',
              'accountSummary',
            ]);
          }

          const synthesizedClosed = disappearedOpenPositions
            .map((position) => buildSynthesizedClosedPosition(position, normalizedLogin))
            .filter((item): item is ClosedPosition => item !== null);
          const synthesizedDeals = synthesizedClosed
            .map((closed) => buildSynthesizedClosedDeal(closed))
            .filter((item): item is Deal => item !== null);

          scheduleOpenPositionsCacheWrite(normalizedLogin, effectiveNextPositions);

          return {
            positions: effectiveNextPositions,
            knownOpenPositions: mergeKnownOpenPositions(removeIdsFromKnownOpenPositions(latestState.knownOpenPositions, new Set(disappearedOpenPositions.map((position) => String(position.id)))), effectiveNextPositions),
            recentlyClosedPositions: upsertRecentlyClosedPositions(
              latestState.recentlyClosedPositions,
              synthesizedClosed,
            ),
            recentlyClosedDeals: upsertRecentlyClosedDeals(
              latestState.recentlyClosedDeals,
              synthesizedDeals,
            ),
            isLoading: false,
            hydratedLogin: normalizedLogin,
            lastError: null,
          };
        });

        if (disappearedCount > 0) {
          flushPositionsSubscribersNow();
        }
      } catch (e) {
        if (!isPositionsCacheScopeCurrent(cacheScope)) {
          return;
        }

        const feedback = classifyTradingError(e, { action: 'load-positions' });
        if (feedback.kind === 'rate-limit') {
          const retryAfterSeconds =
            feedback.retryAfterSeconds ?? getRetryAfterSeconds(e) ?? DEFAULT_RATE_LIMIT_BACKOFF_SECONDS;
          positionsRateLimitUntilByNamespace.set(
            cacheScope.cacheNamespace,
            Date.now() + retryAfterSeconds * 1000,
          );
        } else {
          warnPositionsStateDiagnostic('[PositionsState] Failed to fetch positions', e);
        }

        set({
          isLoading: false,
          lastError: feedback,
        });
      } finally {
        // Scope can flip mid-request (session handoff). Always clear the local
        // loading flag for this login so later post-trade refreshes are not stuck.
        if (get().isLoading && get().lastFetchLogin === normalizedLogin) {
          set({ isLoading: false });
        }
      }
    };

    const flight = runRefresh().finally(() => {
      if (positionsRefreshInFlightByLogin.get(normalizedLogin) === flight) {
        positionsRefreshInFlightByLogin.delete(normalizedLogin);
      }

      if (pendingPositionsRefreshLogins.has(normalizedLogin)) {
        pendingPositionsRefreshLogins.delete(normalizedLogin);
        void get().refreshPositions(normalizedLogin);
      }
    });

    positionsRefreshInFlightByLogin.set(normalizedLogin, flight);
    await flight;
  },
}));

/**
 * Cancels deferred cache work and removes all position data tied to the prior
 * broker session. Already-started storage operations are harmless because
 * their key is namespaced and their captured identity cannot hydrate again.
 */
export const resetPositionsSessionState = (): void => {
  // Bump the reset generation so any in-flight cache read/write or REST refresh aborts.
  positionsCacheResetGeneration += 1;
  positionsBurstCoalescer?.reset();
  deferPositionsUiNotificationsDepth = 0;

  // Cancel any pending debounced AsyncStorage flush timer.
  if (openPositionsCacheWriteTimer) {
    clearTimeout(openPositionsCacheWriteTimer);
    openPositionsCacheWriteTimer = null;
  }

  // Clear all per-namespace and per-login tracking maps and sets.
  pendingOpenPositionsCacheWrites.clear();
  latestOpenPositionsCacheSignatureByNamespace.clear();
  pendingPositionsRefreshLogins.clear();
  positionsRefreshInFlightByLogin.clear();
  pendingBypassOptimisticPreserveIdsByLogin.clear();
  barrierRetryQueuedByLogin.clear();
  positionsRateLimitUntilByNamespace.clear();
  optimisticCloseUntilByPositionId.clear();
  partialCloseVolumeGuardByPositionId.clear();
  readSlTpMonitorModule()?.resetSlTpTriggerReconcileMonitor();

  // Reset the Zustand store back to its empty initial state.
  usePositionsState.setState({
    positions: [],
    positionSnapshots: {},
    knownOpenPositions: [],
    recentlyClosedPositions: [],
    recentlyClosedDeals: [],
    isLoading: false,
    lastFetchLogin: null,
    hydratedLogin: null,
    lastError: null,
  });
};

// Automatically reset all position state whenever the active broker session transitions.
subscribeActiveBrokerSession((event) => {
  if (event.type === 'transition') {
    resetPositionsSessionState();
  }
});

// Wire the live-tick SL/TP pinpoint crossing monitor to authoritative REST refresh.
readSlTpMonitorModule()?.registerSlTpReconcileRuntime({
  getAccountLogin: () => {
    const state = usePositionsState.getState();
    return state.lastFetchLogin ?? state.hydratedLogin ?? resolveTradingLoginString() ?? null;
  },
  refreshPositionsForCrossedTickets: (accountLogin, crossedTicketIds) => {
    queueSlTpCrossedOptimisticPreserveBypass(accountLogin, crossedTicketIds);
    return usePositionsState.getState().refreshPositions(accountLogin);
  },
});

// Trim historical snapshots and locally synthesized closed-trade caches under OS memory pressure
// or backgrounding while leaving every currently open position intact.
registerMemoryPressureListener((reason) => {
  pruneExpiredPositionGuards();
  const isTradeClose = (reason as string) === 'tradeClose' || (reason as string) === 'tradeBurst';
  const maxRecentClosed = reason === 'memoryWarning' || reason === 'manual' ? 30 : isTradeClose ? 60 : 80;
  usePositionsState.setState((state) => {
    const openIds = new Set(state.positions.map((pos) => String(pos.id)));
    const snapshotKeys = Object.keys(state.positionSnapshots);
    const hasStaleSnapshots = snapshotKeys.some((id) => !openIds.has(id));
    const hasExcessKnownOpen = isTradeClose ? state.knownOpenPositions.length > state.positions.length : state.knownOpenPositions.length > state.positions.length + 20;
    const hasExcessRecentPositions = state.recentlyClosedPositions.length > maxRecentClosed;
    const hasExcessRecentDeals = state.recentlyClosedDeals.length > maxRecentClosed;

    if (!hasStaleSnapshots && !hasExcessKnownOpen && !hasExcessRecentPositions && !hasExcessRecentDeals) {
      return state;
    }

    const nextSnapshots = hasStaleSnapshots
      ? Object.fromEntries(
          Object.entries(state.positionSnapshots).filter(([id]) => openIds.has(id)),
        )
      : state.positionSnapshots;

    return {
      positionSnapshots: nextSnapshots,
      knownOpenPositions: hasExcessKnownOpen ? state.positions : state.knownOpenPositions,
      recentlyClosedPositions: hasExcessRecentPositions
        ? state.recentlyClosedPositions.slice(0, maxRecentClosed)
        : state.recentlyClosedPositions,
      recentlyClosedDeals: hasExcessRecentDeals
        ? state.recentlyClosedDeals.slice(0, maxRecentClosed)
        : state.recentlyClosedDeals,
    };
  });
});

// =============================================================================
// FILE: src/services/tradeHistoryPrewarm.ts
//
// WHAT THIS FILE DOES:
//   Speeds up the trade History screen and Chart deal markers through a
//   two-phase strategy scoped to the active broker session:
//     1. `hydratePersistedTradeHistorySnapshot`: Reads the last saved snapshot
//        of closed positions, deals, and orders for `(brokerId, accountLogin)`
//        from `AsyncStorage` and seeds `appQueryClient` immediately.
//     2. `hydrateAndPrewarmTradeHistory`: Hydrates the disk snapshot first,
//        then schedules background network fetches (`scheduleIdleWork`, 120 ms
//        after bootstrap) for deals, closed positions, and orders, streaming
//        each page into `appQueryClient` and persisting an updated snapshot to
//        `AsyncStorage`.
//
// WHAT THIS DOES IN THE UI:
//   - Eliminates blank loading states when opening the History tab or viewing
//     historical deal markers on the Chart tab by painting cached rows
//     immediately (with `updatedAt: 0` on closed positions so TanStack Query
//     still revalidates them), then updating the UI live as fresh pages arrive.
// =============================================================================

// Unencrypted key-value storage used to cache capped trade-history snapshots per broker and account.
import AsyncStorage from '@react-native-async-storage/async-storage';

// API clients, normalizers, and types for deals, orders, and closed positions.
import { fetchAccountDealHistory, dealsApi, type Deal, type DealHistoryResult } from '../api/deals';
import { normalizeOrderHistoryRow } from '../api/orders/orderHistory';
import { ordersApi, type LoginOrder } from '../api/orders';
import { positionsApi, type ClosedPosition } from '../api/positions';

// Helper that resolves the user's selected History date filter into epoch millisecond bounds.
import { resolveEffectiveHistoryDateRange } from '../features/history/historyDateRange';

// Query key builders and time-range filter helpers for chart deals, account deals, orders, and position history.
import { getChartDealsQueryKey } from '../query/deals';
import { buildAccountDealsQueryKey, filterDealsByTimeRange } from '../query/dealsHistory';
import { getOrdersByLoginQueryKey } from '../query/orders';
import { getPositionHistoryQueryKey } from '../query/positions';

// Provenance verification helper ensuring background work aborts if the session changes.
import {
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

// Shared TanStack Query client read by the History and Chart UI screens.
import { appQueryClient } from '../state/providers/AppProviders';

// User preferences store holding the active History date-range filter selection.
import { useUserPreferences } from '../state/userPreferences';

// Idle scheduler used to defer background history fetches until startup frames settle.
import { scheduleIdleWork } from '../utils/startupScheduler';

// Key prefix for persisted trade history snapshots in `AsyncStorage`.
const PERSISTED_TRADE_HISTORY_PREFIX = 'rtx5-trade-history-v1';

// Maximum number of closed positions, deals, and orders stored per account on disk.
const MAX_PERSISTED_POSITIONS = 500;
const MAX_PERSISTED_DEALS = 1000;
const MAX_PERSISTED_ORDERS = 500;

// Bound speculative background prewarm to a single compact page of deals (200 rows),
// newest closed-position window (90 days), and 1 page of order history so boot/resume
// never saturates slow cellular links or loads 50k+ rows into RAM before History opens.
const PREWARM_DEALS_MAX_PAGES = 1;
const PREWARM_DEALS_LIMIT = 200;
const PREWARM_POSITIONS_MAX_WINDOWS = 1;
const PREWARM_ORDERS_MAX_PAGES = 1;
const PREWARM_SESSION_TTL_MS = 10 * 60_000;

type PrewarmNetworkQualityModule = {
  isLinkDownNetwork?: () => boolean;
  isOfflineNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
};

type PrewarmDeviceTierModule = {
  shouldConserveDeviceMemory?: () => boolean;
  hasConfirmedHighRamDevice?: () => boolean;
  getObservedTotalDeviceRamBytes?: () => number | null;
};

const FOUR_GB_CONSERVATION_THRESHOLD_BYTES = 4.25 * 1024 * 1024 * 1024;

// Lazy, sandbox-safe lookups so isolated VM unit tests that do not mock networkQuality
// or devicePerformanceTier still evaluate cleanly while native runtime honors both guards.
const shouldSkipSpeculativeTradeHistoryPrewarm = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nq = require('../utils/networkQuality') as PrewarmNetworkQualityModule;
    const isHardOffline =
      typeof nq?.isLinkDownNetwork === 'function'
        ? nq.isLinkDownNetwork()
        : Boolean(nq?.isOfflineNetwork?.());
    if (isHardOffline || nq?.isLowBandwidthNetwork?.()) {
      return true;
    }
  } catch {
    // Safe fallback when networkQuality is unavailable in isolated tests.
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const tier = require('../utils/devicePerformanceTier') as PrewarmDeviceTierModule;
    if (tier?.shouldConserveDeviceMemory?.()) {
      return true;
    }
    if (typeof tier?.hasConfirmedHighRamDevice === 'function') {
      if (!tier.hasConfirmedHighRamDevice()) {
        return true;
      }
    } else if (typeof tier?.getObservedTotalDeviceRamBytes === 'function') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const rn = require('react-native') as { Platform?: { OS?: string } };
        const os = rn?.Platform?.OS;
        if (os === 'ios' || os === 'android') {
          const observed = tier.getObservedTotalDeviceRamBytes();
          if (observed === null || observed <= FOUR_GB_CONSERVATION_THRESHOLD_BYTES) {
            return true;
          }
        }
      } catch {
        // Non-RN test environment falls through cleanly.
      }
    }
  } catch {
    // Safe fallback when devicePerformanceTier is unavailable in isolated tests.
  }

  return false;
};

/**
 * Closed positions restored from disk are only a first paint: an older,
 * capped copy of the history. They are stamped as never fetched, so the first
 * screen that reads them reloads instead of trusting them for the whole
 * stale window of the live query.
 */
const PERSISTED_POSITIONS_UPDATED_AT = 0;

// Shape of the JSON snapshot persisted in `AsyncStorage` per `(brokerId, accountLogin)`.
type PersistedTradeHistorySnapshot = {
  version: 1;
  brokerId: string;
  accountLogin: string;
  savedAt: number;
  closedPositions: ClosedPosition[];
  deals: Deal[];
  dealsComplete: boolean;
  orders: LoginOrder[];
};

// Builds the scoped `AsyncStorage` key for `(brokerId, accountLogin)`.
const buildStorageKey = (brokerId: string, accountLogin: string): string =>
  `${PERSISTED_TRADE_HISTORY_PREFIX}:${encodeURIComponent(brokerId.trim().toLowerCase())}:${encodeURIComponent(accountLogin.trim())}`;

// Tracks session keys (`${cacheNamespace}:${credentialGeneration}`) that already have an active prewarm job.
const inFlightPrewarmBySession = new Set<string>();

// Tracks completed prewarm timestamps per session `cacheNamespace` (10-minute TTL)
// so repeated foreground `background -> active` resumes do not re-trigger history storms.
const completedPrewarmBySession = new Map<string, number>();

const pruneExpiredPrewarmSessions = (now: number): void => {
  for (const [key, completedAt] of completedPrewarmBySession.entries()) {
    if (now - completedAt >= PREWARM_SESSION_TTL_MS) {
      completedPrewarmBySession.delete(key);
    }
  }
};

// Tracks namespaces whose disk trade-history snapshot has already been hydrated in this session
// so bootstrap + prewarm never read and parse the same JSON blob twice.
const hydratedDiskSnapshotNamespaces = new Set<string>();

/** Clears speculative trade history prewarm cooldown state and pending write timers (called on logout/teardown and tests). */
export function clearTradeHistoryPrewarmState(): void {
  inFlightPrewarmBySession.clear();
  completedPrewarmBySession.clear();
  hydratedDiskSnapshotNamespaces.clear();
  for (const entry of pendingTradeHistoryWrites.values()) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.resolve();
  }
  pendingTradeHistoryWrites.clear();
}

export const __resetTradeHistoryPrewarmForTests = clearTradeHistoryPrewarmState;

// Keep at most 3 account trade-history snapshots on disk so multi-account switching never triggers Android SQLITE_FULL.
const MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS = 3;
const TRADE_HISTORY_WRITE_COALESCE_MS = 300;

type PendingTradeHistoryPatch = {
  brokerId: string;
  accountLogin: string;
  provenance: ActiveBrokerSessionProvenance;
  patch: Partial<Pick<PersistedTradeHistorySnapshot, 'closedPositions' | 'deals' | 'dealsComplete' | 'orders'>>;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: () => void;
};

const pendingTradeHistoryWrites = new Map<string, PendingTradeHistoryPatch>();
let tradeHistoryWriteQueue: Promise<void> = Promise.resolve();

const extractSavedAtTimestamp = (raw: string | null | undefined): number => {
  if (!raw) return 0;
  const match = /"savedAt"\s*:\s*(\d+)/.exec(raw);
  if (!match) return 0;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : 0;
};

// Prunes oldest account snapshots beyond `MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS` (LRU by `savedAt`), preserving `keepKey`.
async function pruneExcessTradeHistorySnapshots(keepKey: string): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const historyKeys = allKeys.filter((k) => k.startsWith(`${PERSISTED_TRADE_HISTORY_PREFIX}:`));
    if (historyKeys.length <= MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS) return;
    const removable = historyKeys.filter((k) => k !== keepKey);
    const excessCount = historyKeys.length - MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS;
    if (excessCount <= 0 || removable.length === 0) return;

    let rankedRemovable = removable;
    try {
      const pairs: ReadonlyArray<readonly [string, string | null]> =
        typeof AsyncStorage.multiGet === 'function'
          ? await AsyncStorage.multiGet(removable)
          : await Promise.all(
              removable.map(async (k) => [k, await AsyncStorage.getItem(k)] as const),
            );
      rankedRemovable = pairs
        .map(([k, raw]) => ({ key: k, savedAt: extractSavedAtTimestamp(raw) }))
        .sort((a, b) => a.savedAt - b.savedAt)
        .map((item) => item.key);
    } catch {
      // Fallback to default key order if reading timestamps fails.
    }

    await AsyncStorage.multiRemove(rankedRemovable.slice(0, excessCount));
  } catch {
    // Best-effort cleanup only.
  }
}

// Reads the persisted trade history snapshot from `AsyncStorage` and seeds empty query cache entries for the UI.
async function hydratePersistedTradeHistory(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): Promise<void> {
  // Require `accountLogin` to parse as a positive safe integer.
  const loginNum = Number(accountLogin);
  if (!Number.isSafeInteger(loginNum) || loginNum <= 0) return;

  try {
    // Read the JSON snapshot from `AsyncStorage` and verify `provenance` is still current.
    const raw = await AsyncStorage.getItem(buildStorageKey(brokerId, accountLogin));
    if (!raw || !isActiveBrokerSessionProvenanceCurrent(provenance)) return;

    // Parse and verify the snapshot version, `brokerId`, and `accountLogin`.
    const parsed = JSON.parse(raw) as Partial<PersistedTradeHistorySnapshot>;
    if (
      parsed?.version !== 1 ||
      parsed.brokerId !== brokerId ||
      parsed.accountLogin !== accountLogin
    ) {
      return;
    }

    // Resolve the user's active History screen date-range filter into millisecond and second bounds.
    const prefs = useUserPreferences.getState();
    const { fromMs, toMs } = resolveEffectiveHistoryDateRange(
      prefs.historyRange,
      prefs.historyFromMs,
      prefs.historyToMs,
    );

    const posFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const posTo = toMs != null ? Math.floor(toMs / 1000) : undefined;
    const dealsFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const dealsTo = toMs != null ? Math.floor(toMs / 1000) : undefined;
    const dealsToExclusive = dealsTo != null ? dealsTo + 1 : undefined;

    // Seed closed positions into both the all-time and ranged query keys (stamped with `updatedAt: 0` so live queries still refetch).
    if (Array.isArray(parsed.closedPositions) && parsed.closedPositions.length > 0) {
      const allTimePosKey = getPositionHistoryQueryKey(cacheNamespace, loginNum, undefined, undefined, undefined, undefined);
      if (!appQueryClient.getQueryData(allTimePosKey)) {
        appQueryClient.setQueryData(allTimePosKey, parsed.closedPositions, {
          updatedAt: PERSISTED_POSITIONS_UPDATED_AT,
        });
      }

      if (posFrom !== undefined || posTo !== undefined) {
        const rangedPosKey = getPositionHistoryQueryKey(cacheNamespace, loginNum, undefined, undefined, posFrom, posTo);
        if (!appQueryClient.getQueryData(rangedPosKey)) {
          appQueryClient.setQueryData(rangedPosKey, parsed.closedPositions, {
            updatedAt: PERSISTED_POSITIONS_UPDATED_AT,
          });
        }
      }
    }

    // Seed deals into both the Chart deals query key and the ranged History deals query key.
    if (Array.isArray(parsed.deals) && parsed.deals.length > 0) {
      const fullDealResult: DealHistoryResult = {
        deals: parsed.deals,
        complete: parsed.dealsComplete !== false,
        reason: null,
        fullFetchedAt: parsed.savedAt ?? Date.now(),
      };

      const chartDealsKey = getChartDealsQueryKey(cacheNamespace, loginNum);
      if (!appQueryClient.getQueryData(chartDealsKey)) {
        appQueryClient.setQueryData(chartDealsKey, fullDealResult);
      }

      const historyDealsKey = buildAccountDealsQueryKey(cacheNamespace, loginNum, dealsFrom, dealsTo);
      if (!appQueryClient.getQueryData(historyDealsKey)) {
        const historyDealResult =
          dealsFrom === undefined && dealsToExclusive === undefined
            ? fullDealResult
            : {
              ...fullDealResult,
              deals: filterDealsByTimeRange(parsed.deals, dealsFrom, dealsToExclusive),
            };
        appQueryClient.setQueryData(historyDealsKey, historyDealResult);
      }
    }

    // Seed orders into both the all-time and ranged order-history query keys.
    if (Array.isArray(parsed.orders) && parsed.orders.length > 0) {
      const allTimeOrdersKey = [...getOrdersByLoginQueryKey(cacheNamespace, loginNum), undefined, undefined] as const;
      if (!appQueryClient.getQueryData(allTimeOrdersKey)) {
        appQueryClient.setQueryData(allTimeOrdersKey, parsed.orders);
      }

      if (posFrom !== undefined || posTo !== undefined) {
        const rangedOrdersKey = [...getOrdersByLoginQueryKey(cacheNamespace, loginNum), posFrom, posTo] as const;
        if (!appQueryClient.getQueryData(rangedOrdersKey)) {
          appQueryClient.setQueryData(rangedOrdersKey, parsed.orders);
        }
      }
    }
  } catch {
    // Ignore corrupt or unavailable local cache; network prewarm follows immediately.
  }
}

// Coalesces and serializes `patch` writes per `(brokerId, accountLogin)` so parallel deals/positions/orders
// fetches merge into one atomic `AsyncStorage` write instead of 3 racing read-modify-writes.
function persistTradeHistorySnapshot(
  brokerId: string,
  accountLogin: string,
  provenance: ActiveBrokerSessionProvenance,
  patch: Partial<Pick<PersistedTradeHistorySnapshot, 'closedPositions' | 'deals' | 'dealsComplete' | 'orders'>>,
): Promise<void> {
  if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return Promise.resolve();
  const key = buildStorageKey(brokerId, accountLogin);
  const existingPending = pendingTradeHistoryWrites.get(key);
  if (existingPending) {
    existingPending.provenance = provenance;
    existingPending.patch = { ...existingPending.patch, ...patch };
    return tradeHistoryWriteQueue;
  }

  return new Promise<void>((resolve) => {
    const entry: PendingTradeHistoryPatch = {
      brokerId,
      accountLogin,
      provenance,
      patch: { ...patch },
      timer: null,
      resolve,
    };
    entry.timer = setTimeout(() => {
      entry.timer = null;
      pendingTradeHistoryWrites.delete(key);
      tradeHistoryWriteQueue = tradeHistoryWriteQueue
        .then(async () => {
          if (!isActiveBrokerSessionProvenanceCurrent(entry.provenance)) return;
          const hasAllThreeArrays =
            entry.patch.closedPositions !== undefined &&
            entry.patch.deals !== undefined &&
            entry.patch.orders !== undefined;
          let existing: Partial<PersistedTradeHistorySnapshot> | null = null;
          if (!hasAllThreeArrays) {
            const existingRaw = await AsyncStorage.getItem(key);
            if (!isActiveBrokerSessionProvenanceCurrent(entry.provenance)) return;
            existing = existingRaw
              ? (JSON.parse(existingRaw) as Partial<PersistedTradeHistorySnapshot>)
              : null;
          }

          const next: PersistedTradeHistorySnapshot = {
            version: 1,
            brokerId: entry.brokerId,
            accountLogin: entry.accountLogin,
            savedAt: Date.now(),
            closedPositions: (entry.patch.closedPositions ?? existing?.closedPositions ?? []).slice(0, MAX_PERSISTED_POSITIONS),
            deals: (entry.patch.deals ?? existing?.deals ?? []).slice(0, MAX_PERSISTED_DEALS),
            dealsComplete: entry.patch.dealsComplete ?? existing?.dealsComplete ?? true,
            orders: (entry.patch.orders ?? existing?.orders ?? []).slice(0, MAX_PERSISTED_ORDERS),
          };

          await AsyncStorage.setItem(key, JSON.stringify(next));
          await pruneExcessTradeHistorySnapshots(key);
        })
        .catch(() => {
          // Best-effort persistence only.
        })
        .finally(resolve);
    }, TRADE_HISTORY_WRITE_COALESCE_MS);
    (entry.timer as { unref?: () => void }).unref?.();
    pendingTradeHistoryWrites.set(key, entry);
  });
}

// Immediately hydrates the persisted trade history snapshot from `AsyncStorage` without starting network fetches.
export function hydratePersistedTradeHistorySnapshot(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): void {
  const loginNum = Number(accountLogin);
  if (!brokerId || !accountLogin || !Number.isSafeInteger(loginNum) || loginNum <= 0) {
    return;
  }

  if (hydratedDiskSnapshotNamespaces.has(cacheNamespace)) {
    return;
  }
  hydratedDiskSnapshotNamespaces.add(cacheNamespace);
  void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);
}

// Hydrates persisted trade history immediately (unless already hydrated in this session) and schedules background network prewarming for deals, closed positions, and orders.
export function hydrateAndPrewarmTradeHistory(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
  options?: { skipDiskHydrate?: boolean },
): void {
  const loginNum = Number(accountLogin);
  if (!brokerId || !accountLogin || !Number.isSafeInteger(loginNum) || loginNum <= 0) {
    return;
  }

  const now = Date.now();
  pruneExpiredPrewarmSessions(now);

  // Skip repeated prewarm runs on foreground `background -> active` resumes within the 10-min TTL.
  const lastCompletedAt = completedPrewarmBySession.get(cacheNamespace);
  if (lastCompletedAt !== undefined && now - lastCompletedAt < PREWARM_SESSION_TTL_MS) {
    return;
  }

  // Deduplicate prewarm runs per `${cacheNamespace}:${credentialGeneration}`.
  const prewarmKey = `${cacheNamespace}:${provenance.credentialGeneration}`;
  if (inFlightPrewarmBySession.has(prewarmKey)) {
    return;
  }

  // Step 1: Hydrate the persisted disk snapshot into QueryClient if bootstrap has not already done so.
  if (options?.skipDiskHydrate !== true && !hydratedDiskSnapshotNamespaces.has(cacheNamespace)) {
    hydratedDiskSnapshotNamespaces.add(cacheNamespace);
    void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);
  }

  // Skip automatic speculative network prewarm on offline, low-bandwidth, or low-RAM devices;
  // HistoryScreen still fetches on demand whenever the user visits it.
  if (shouldSkipSpeculativeTradeHistoryPrewarm()) {
    return;
  }

  inFlightPrewarmBySession.add(prewarmKey);

  // Step 2: Schedule live background prewarm shortly after bootstrap settles
  // so Quotes/Chart startup frames and initial TCP snapshots stay uncontested.
  scheduleIdleWork(() => {
    // Release `prewarmKey` and exit if the session changed or network/memory constraints engaged.
    if (
      !isActiveBrokerSessionProvenanceCurrent(provenance) ||
      shouldSkipSpeculativeTradeHistoryPrewarm()
    ) {
      inFlightPrewarmBySession.delete(prewarmKey);
      return;
    }

    // Resolve the current History date-range filter into epoch seconds.
    const prefs = useUserPreferences.getState();
    const { fromMs, toMs } = resolveEffectiveHistoryDateRange(
      prefs.historyRange,
      prefs.historyFromMs,
      prefs.historyToMs,
    );

    const posFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const posTo = toMs != null ? Math.floor(toMs / 1000) : undefined;
    const dealsFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const dealsTo = toMs != null ? Math.floor(toMs / 1000) : undefined;
    const dealsToExclusive = dealsTo != null ? dealsTo + 1 : undefined;

    let anyNetworkPrewarmSucceeded = false;

    // Task A: Fetch a compact single page (200 rows) of account deal history.
    const dealsPromise = (async () => {
      try {
        const chartDealsKey = getChartDealsQueryKey(cacheNamespace, loginNum);
        const historyDealsKey = buildAccountDealsQueryKey(cacheNamespace, loginNum, dealsFrom, dealsTo);
        const shouldCommitPrewarmDeals = (
          targetKey: readonly unknown[],
          candidate: DealHistoryResult,
        ): boolean => {
          const existing = appQueryClient.getQueryData<DealHistoryResult>(targetKey);
          if (!existing || existing.deals.length === 0) return true;
          // Never downgrade an already-complete or larger live History cache with a capped 200-row prewarm slice.
          if (existing.complete && !candidate.complete) return false;
          if (existing.deals.length > candidate.deals.length && !candidate.complete) return false;
          return true;
        };

        let result: DealHistoryResult;
        try {
          const compactPageFetcher = typeof dealsApi.getAccountDeals === 'function'
            ? (_limit: number, offset: number, from?: number, to?: number) =>
              dealsApi.getAccountDeals(PREWARM_DEALS_LIMIT, offset, from, to)
            : undefined;
          const fetched = await fetchAccountDealHistory({
            maxPages: PREWARM_DEALS_MAX_PAGES,
            ...(compactPageFetcher ? { fetchPage: compactPageFetcher } : {}),
            onProgress: (partial) => {
              if (!isActiveBrokerSessionProvenanceCurrent(provenance) || partial.deals.length === 0) return;
              if (shouldCommitPrewarmDeals(chartDealsKey, partial)) {
                appQueryClient.setQueryData(chartDealsKey, partial);
              }
              const rangedPartial: DealHistoryResult =
                dealsFrom === undefined && dealsToExclusive === undefined
                  ? partial
                  : {
                    ...partial,
                    deals: filterDealsByTimeRange(partial.deals, dealsFrom, dealsToExclusive),
                  };
              if (shouldCommitPrewarmDeals(historyDealsKey, rangedPartial)) {
                appQueryClient.setQueryData(historyDealsKey, rangedPartial);
              }
            },
          });
          result = fetched.deals.length >= PREWARM_DEALS_LIMIT
            ? { ...fetched, complete: false, reason: 'page-limit' }
            : fetched;
        } catch {
          // Fall back to a compact single-page legacy deal fetch if paged deal history fails.
          const fallbackDeals = await dealsApi.getDeals(loginNum, PREWARM_DEALS_LIMIT, 0);
          result = {
            deals: fallbackDeals,
            complete: false,
            reason: 'legacy-fallback',
            fullFetchedAt: Date.now(),
          };
        }

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        anyNetworkPrewarmSucceeded = true;

        // Commit final deal history into `appQueryClient` only if it does not downgrade a richer live cache.
        // Stamp incomplete/capped prewarm results with `updatedAt: 0` so opening History paints cached
        // rows immediately and still triggers a full background refresh instead of treating a capped
        // 200-deal slice as fresh.
        const dealsCacheOptions = result.complete ? undefined : { updatedAt: PERSISTED_POSITIONS_UPDATED_AT };
        if (shouldCommitPrewarmDeals(chartDealsKey, result)) {
          appQueryClient.setQueryData(chartDealsKey, result, dealsCacheOptions);
        }
        const rangedResult: DealHistoryResult =
          dealsFrom === undefined && dealsToExclusive === undefined
            ? result
            : {
              ...result,
              deals: filterDealsByTimeRange(result.deals, dealsFrom, dealsToExclusive),
            };
        if (shouldCommitPrewarmDeals(historyDealsKey, rangedResult)) {
          appQueryClient.setQueryData(historyDealsKey, rangedResult, dealsCacheOptions);
        }

        void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
          deals: result.deals,
          dealsComplete: result.complete,
        });
      } catch {
        // Silent background warmup; HistoryScreen handles foreground retries.
      }
    })();

    // Task B: Fetch closed position history (streaming partial pages into `appQueryClient`).
    const positionsPromise = (async () => {
      try {
        const posKey = getPositionHistoryQueryKey(
          cacheNamespace,
          loginNum,
          undefined,
          undefined,
          posFrom,
          posTo,
        );

        const canCommitPrewarmPositions = (candidate: ClosedPosition[]): boolean => {
          const existing = appQueryClient.getQueryData<ClosedPosition[]>(posKey);
          const existingUpdatedAt = appQueryClient.getQueryState(posKey)?.dataUpdatedAt ?? 0;
          // Never clobber an already-fetched live multi-window cache with a 1-window prewarm slice.
          if (existing && existing.length > 0 && existingUpdatedAt > 0) return false;
          if (existing && existing.length > candidate.length) return false;
          return true;
        };

        const closedPositions = await positionsApi.getPositionHistory(loginNum, {
          from: posFrom,
          to: posTo,
          maxWindows: PREWARM_POSITIONS_MAX_WINDOWS,
          dedupScope: cacheNamespace,
          onProgress: (partial) => {
            if (!isActiveBrokerSessionProvenanceCurrent(provenance) || partial.length === 0) return;
            if (!canCommitPrewarmPositions(partial)) return;
            appQueryClient.setQueryData(posKey, partial, {
              updatedAt: PERSISTED_POSITIONS_UPDATED_AT,
            });
          },
        });

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        anyNetworkPrewarmSucceeded = true;
        // Mark the bounded all-time prewarm as stale (`updatedAt: 0`) so opening History
        // paints the newest 90 days immediately and seamlessly loads older windows if needed.
        if (canCommitPrewarmPositions(closedPositions)) {
          appQueryClient.setQueryData(
            posKey,
            closedPositions,
            posFrom === undefined && posTo === undefined
              ? { updatedAt: PERSISTED_POSITIONS_UPDATED_AT }
              : undefined,
          );
        }

        // Persist closed positions to disk only when fetched without a date-range filter.
        if (posFrom === undefined && posTo === undefined) {
          void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
            closedPositions,
          });
        }
      } catch {
        // Silent background warmup.
      }
    })();

    // Task C: Fetch and normalize a single bounded page of order history after deals and closed positions settle.
    const runOrdersPrewarm = async () => {
      try {
        const orders = await ordersApi.getOrderHistory(loginNum, {
          from: posFrom,
          to: posTo,
          maxPages: PREWARM_ORDERS_MAX_PAGES,
        });

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        anyNetworkPrewarmSucceeded = true;
        const normalized = orders.map((row) => normalizeOrderHistoryRow(row));
        const ordersPrewarmCapped = orders.length >= 1000 || (posFrom === undefined && posTo === undefined);
        appQueryClient.setQueryData(
          [...getOrdersByLoginQueryKey(cacheNamespace, loginNum), posFrom, posTo],
          normalized,
          ordersPrewarmCapped ? { updatedAt: PERSISTED_POSITIONS_UPDATED_AT } : undefined,
        );

        if (posFrom === undefined && posTo === undefined) {
          void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
            orders: normalized,
          });
        }
      } catch {
        // Silent background warmup.
      }
    };

    // Run Task C once Tasks A and B settle, record completion TTL, and always clear `prewarmKey` in `finally`.
    void Promise.allSettled([dealsPromise, positionsPromise]).then(async () => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      if (!shouldSkipSpeculativeTradeHistoryPrewarm()) {
        await runOrdersPrewarm();
      }
      if (anyNetworkPrewarmSucceeded && isActiveBrokerSessionProvenanceCurrent(provenance)) {
        const completedAt = Date.now();
        pruneExpiredPrewarmSessions(completedAt);
        completedPrewarmBySession.set(cacheNamespace, completedAt);
      }
    }).finally(() => {
      inFlightPrewarmBySession.delete(prewarmKey);
    });
  }, { delayMs: 120 });
}

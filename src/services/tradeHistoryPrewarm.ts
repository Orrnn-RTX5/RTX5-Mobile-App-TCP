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

// Bound background login prewarm to the newest deals page (1,000 rows) and newest
// closed-position window (90 days) so heavy accounts do not load 50k+ rows into RAM
// before the user ever opens History. Opening History seamlessly streams older pages.
const PREWARM_DEALS_MAX_PAGES = 1;
const PREWARM_POSITIONS_MAX_WINDOWS = 1;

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

// Keep at most 3 account trade-history snapshots on disk so multi-account switching never triggers Android SQLITE_FULL.
const MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS = 3;
const TRADE_HISTORY_WRITE_COALESCE_MS = 300;

type PendingTradeHistoryPatch = {
  brokerId: string;
  accountLogin: string;
  provenance: ActiveBrokerSessionProvenance;
  patch: Partial<Pick<PersistedTradeHistorySnapshot, 'closedPositions' | 'deals' | 'dealsComplete' | 'orders'>>;
  timer: ReturnType<typeof setTimeout> | null;
};

const pendingTradeHistoryWrites = new Map<string, PendingTradeHistoryPatch>();
let tradeHistoryWriteQueue: Promise<void> = Promise.resolve();

// Prunes older account snapshots beyond `MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS`, preserving `keepKey`.
async function pruneExcessTradeHistorySnapshots(keepKey: string): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const historyKeys = allKeys.filter((k) => k.startsWith(`${PERSISTED_TRADE_HISTORY_PREFIX}:`));
    if (historyKeys.length <= MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS) return;
    const removable = historyKeys.filter((k) => k !== keepKey);
    const excessCount = historyKeys.length - MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS;
    if (excessCount <= 0 || removable.length === 0) return;
    await AsyncStorage.multiRemove(removable.slice(0, excessCount));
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
    const dealsTo = toMs != null ? Math.ceil((toMs + 1) / 1000) : undefined;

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
        appQueryClient.setQueryData(historyDealsKey, {
          ...fullDealResult,
          deals: filterDealsByTimeRange(parsed.deals, dealsFrom, dealsTo),
        });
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
    };
    entry.timer = setTimeout(() => {
      pendingTradeHistoryWrites.delete(key);
      tradeHistoryWriteQueue = tradeHistoryWriteQueue
        .then(async () => {
          if (!isActiveBrokerSessionProvenanceCurrent(entry.provenance)) return;
          const existingRaw = await AsyncStorage.getItem(key);
          if (!isActiveBrokerSessionProvenanceCurrent(entry.provenance)) return;
          const existing = existingRaw
            ? (JSON.parse(existingRaw) as Partial<PersistedTradeHistorySnapshot>)
            : null;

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

  void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);
}

// Hydrates persisted trade history immediately and schedules background network prewarming for deals, closed positions, and orders.
export function hydrateAndPrewarmTradeHistory(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): void {
  const loginNum = Number(accountLogin);
  if (!brokerId || !accountLogin || !Number.isSafeInteger(loginNum) || loginNum <= 0) {
    return;
  }

  // Deduplicate prewarm runs per `${cacheNamespace}:${credentialGeneration}`.
  const prewarmKey = `${cacheNamespace}:${provenance.credentialGeneration}`;
  if (inFlightPrewarmBySession.has(prewarmKey)) {
    return;
  }

  inFlightPrewarmBySession.add(prewarmKey);

  // Step 1: Ensure persisted snapshot is hydrated into QueryClient immediately.
  void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);

  // Step 2: Schedule live background prewarm shortly after bootstrap settles
  // so Quotes/Chart startup frames and initial TCP snapshots stay uncontested.
  scheduleIdleWork(() => {
    // Release `prewarmKey` and exit if the session changed before idle work started.
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) {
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
    const dealsTo = toMs != null ? Math.ceil((toMs + 1) / 1000) : undefined;

    // Task A: Fetch account deal history (streaming partial pages into Chart and History query caches).
    const dealsPromise = (async () => {
      try {
        let result: DealHistoryResult;
        try {
          result = await fetchAccountDealHistory({
            maxPages: PREWARM_DEALS_MAX_PAGES,
            onProgress: (partial) => {
              if (!isActiveBrokerSessionProvenanceCurrent(provenance) || partial.deals.length === 0) return;
              appQueryClient.setQueryData(getChartDealsQueryKey(cacheNamespace, loginNum), partial);
              appQueryClient.setQueryData(
                buildAccountDealsQueryKey(cacheNamespace, loginNum, dealsFrom, dealsTo),
                {
                  ...partial,
                  deals: filterDealsByTimeRange(partial.deals, dealsFrom, dealsTo),
                },
              );
            },
          });
        } catch {
          // Fall back to a single 1000-row legacy deal fetch if paged deal history fails.
          const fallbackDeals = await dealsApi.getDeals(loginNum, 1000, 0);
          result = {
            deals: fallbackDeals,
            complete: false,
            reason: 'legacy-fallback',
            fullFetchedAt: Date.now(),
          };
        }

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;

        // Commit final deal history into `appQueryClient` and persist to `AsyncStorage`.
        appQueryClient.setQueryData(getChartDealsQueryKey(cacheNamespace, loginNum), result);
        appQueryClient.setQueryData(
          buildAccountDealsQueryKey(cacheNamespace, loginNum, dealsFrom, dealsTo),
          {
            ...result,
            deals: filterDealsByTimeRange(result.deals, dealsFrom, dealsTo),
          },
        );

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

        const closedPositions = await positionsApi.getPositionHistory(loginNum, {
          from: posFrom,
          to: posTo,
          maxWindows: PREWARM_POSITIONS_MAX_WINDOWS,
          onProgress: (partial) => {
            if (!isActiveBrokerSessionProvenanceCurrent(provenance) || partial.length === 0) return;
            appQueryClient.setQueryData(posKey, partial, {
              updatedAt: PERSISTED_POSITIONS_UPDATED_AT,
            });
          },
        });

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        // Mark the bounded all-time prewarm as stale (`updatedAt: 0`) so opening History
        // paints the newest 90 days immediately and seamlessly loads older windows if needed.
        appQueryClient.setQueryData(
          posKey,
          closedPositions,
          posFrom === undefined && posTo === undefined
            ? { updatedAt: PERSISTED_POSITIONS_UPDATED_AT }
            : undefined,
        );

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

    // Task C: Fetch and normalize order history after deals and closed positions settle.
    const runOrdersPrewarm = async () => {
      try {
        const orders = await ordersApi.getOrderHistory(loginNum, {
          from: posFrom,
          to: posTo,
        });

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        const normalized = orders.map((row) => normalizeOrderHistoryRow(row));
        appQueryClient.setQueryData(
          [...getOrdersByLoginQueryKey(cacheNamespace, loginNum), posFrom, posTo],
          normalized,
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

    // Run Task C once Tasks A and B settle, and always clear `prewarmKey` in `finally`.
    void Promise.allSettled([dealsPromise, positionsPromise]).then(async () => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      await runOrdersPrewarm();
    }).finally(() => {
      inFlightPrewarmBySession.delete(prewarmKey);
    });
  }, { delayMs: 120 });
}

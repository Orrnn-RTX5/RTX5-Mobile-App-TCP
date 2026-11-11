import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchAccountDealHistory, dealsApi, type Deal, type DealHistoryResult } from '../api/deals';
import { normalizeOrderHistoryRow } from '../api/orders/orderHistory';
import { ordersApi, type LoginOrder } from '../api/orders';
import { positionsApi, type ClosedPosition } from '../api/positions';
import { resolveEffectiveHistoryDateRange } from '../features/history/historyDateRange';
import { getChartDealsQueryKey } from '../query/deals';
import { buildAccountDealsQueryKey, filterDealsByTimeRange } from '../query/dealsHistory';
import { getOrdersByLoginQueryKey } from '../query/orders';
import { getPositionHistoryQueryKey } from '../query/positions';
import {
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';
import { appQueryClient } from '../state/providers/AppProviders';
import { useUserPreferences } from '../state/userPreferences';
import { scheduleIdleWork } from '../utils/startupScheduler';

const PERSISTED_TRADE_HISTORY_PREFIX = 'rtx5-trade-history-v1';
const MAX_PERSISTED_POSITIONS = 500;
const MAX_PERSISTED_DEALS = 1000;
const MAX_PERSISTED_ORDERS = 500;
/**
 * Closed positions restored from disk are only a first paint: an older,
 * capped copy of the history. They are stamped as never fetched, so the first
 * screen that reads them reloads instead of trusting them for the whole
 * stale window of the live query.
 */
const PERSISTED_POSITIONS_UPDATED_AT = 0;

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

const buildStorageKey = (brokerId: string, accountLogin: string): string =>
  `${PERSISTED_TRADE_HISTORY_PREFIX}:${encodeURIComponent(brokerId.trim().toLowerCase())}:${encodeURIComponent(accountLogin.trim())}`;

const inFlightPrewarmBySession = new Set<string>();

async function hydratePersistedTradeHistory(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): Promise<void> {
  const loginNum = Number(accountLogin);
  if (!Number.isSafeInteger(loginNum) || loginNum <= 0) return;

  try {
    const raw = await AsyncStorage.getItem(buildStorageKey(brokerId, accountLogin));
    if (!raw || !isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const parsed = JSON.parse(raw) as Partial<PersistedTradeHistorySnapshot>;
    if (
      parsed?.version !== 1 ||
      parsed.brokerId !== brokerId ||
      parsed.accountLogin !== accountLogin
    ) {
      return;
    }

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

async function persistTradeHistorySnapshot(
  brokerId: string,
  accountLogin: string,
  provenance: ActiveBrokerSessionProvenance,
  patch: Partial<Pick<PersistedTradeHistorySnapshot, 'closedPositions' | 'deals' | 'dealsComplete' | 'orders'>>,
): Promise<void> {
  if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
  try {
    const key = buildStorageKey(brokerId, accountLogin);
    const existingRaw = await AsyncStorage.getItem(key);
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const existing = existingRaw
      ? (JSON.parse(existingRaw) as Partial<PersistedTradeHistorySnapshot>)
      : null;

    const next: PersistedTradeHistorySnapshot = {
      version: 1,
      brokerId,
      accountLogin,
      savedAt: Date.now(),
      closedPositions: (patch.closedPositions ?? existing?.closedPositions ?? []).slice(0, MAX_PERSISTED_POSITIONS),
      deals: (patch.deals ?? existing?.deals ?? []).slice(0, MAX_PERSISTED_DEALS),
      dealsComplete: patch.dealsComplete ?? existing?.dealsComplete ?? true,
      orders: (patch.orders ?? existing?.orders ?? []).slice(0, MAX_PERSISTED_ORDERS),
    };
    await AsyncStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Best-effort persistence only.
  }
}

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
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) {
      inFlightPrewarmBySession.delete(prewarmKey);
      return;
    }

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

    const dealsPromise = (async () => {
      try {
        let result: DealHistoryResult;
        try {
          result = await fetchAccountDealHistory({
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
          const fallbackDeals = await dealsApi.getDeals(loginNum, 1000, 0);
          result = {
            deals: fallbackDeals,
            complete: false,
            reason: 'legacy-fallback',
            fullFetchedAt: Date.now(),
          };
        }

        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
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
          onProgress: (partial) => {
            if (!isActiveBrokerSessionProvenanceCurrent(provenance) || partial.length === 0) return;
            appQueryClient.setQueryData(posKey, partial);
          },
        });
        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        appQueryClient.setQueryData(posKey, closedPositions);
        if (posFrom === undefined && posTo === undefined) {
          void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
            closedPositions,
          });
        }
      } catch {
        // Silent background warmup.
      }
    })();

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

    void Promise.allSettled([dealsPromise, positionsPromise]).then(async () => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      await runOrdersPrewarm();
    }).finally(() => {
      inFlightPrewarmBySession.delete(prewarmKey);
    });
  }, { delayMs: 120 });
}

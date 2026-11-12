// =============================================================================
// FILE: tradeHistoryPrewarm.ts
//
// WHAT IT DOES
// Makes the trade History screens open FAST. It has two jobs:
//   JOB 1 - from the phone (instant): show the history saved last time
//           (closed trades, deals, orders), so the screen is not empty.
//   JOB 2 - from the server (in the background, a moment after start-up):
//           download fresh history, put it in the cache, and save a copy on
//           the phone for next time.
//
// SAFETY
// Everything is tied to the login session. If the user logs out or switches
// account, the results are dropped. The saved copy is kept per broker +
// account, so accounts never mix.
//
// WORDS USED
//   closed positions = finished trades
//   deals    = single buy / sell executions
//   orders   = order history
//   cache    = the app's memory that the screens read
//   hydrate  = fill the cache from saved data
//   prewarm  = load data before the user opens the screen
// =============================================================================

// Simple (not secure) storage on the phone.
import AsyncStorage from '@react-native-async-storage/async-storage';
// Lines 2-5: server requests for deals, orders and closed trades, and their
// data types.
import { fetchAccountDealHistory, dealsApi, type Deal, type DealHistoryResult } from '../api/deals';
import { normalizeOrderHistoryRow } from '../api/orders/orderHistory';
import { ordersApi, type LoginOrder } from '../api/orders';
import { positionsApi, type ClosedPosition } from '../api/positions';
// Works out the date range the user chose on the History screen.
import { resolveEffectiveHistoryDateRange } from '../features/history/historyDateRange';
// Lines 7-10: cache addresses of each kind of history.
import { getChartDealsQueryKey } from '../query/deals';
import { buildAccountDealsQueryKey, filterDealsByTimeRange } from '../query/dealsHistory';
import { getOrdersByLoginQueryKey } from '../query/orders';
import { getPositionHistoryQueryKey } from '../query/positions';
// Tells whether the session that started the work is still the active one.
import {
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';
// The app's cache.
import { appQueryClient } from '../state/providers/AppProviders';
// User settings (they hold the chosen date range).
import { useUserPreferences } from '../state/userPreferences';
// Runs a job a little later, when the app is not busy.
import { scheduleIdleWork } from '../utils/startupScheduler';

// Start of the storage name of the saved history ("v1" = format version 1).
const PERSISTED_TRADE_HISTORY_PREFIX = 'rtx5-trade-history-v1';
// Save at most this many items of each kind, to keep the saved copy small.
const MAX_PERSISTED_POSITIONS = 500;
const MAX_PERSISTED_DEALS = 1000;
const MAX_PERSISTED_ORDERS = 500;
// Time stamp 0 means "very old". In simple words: the saved list is shown at
// once, but the screen still downloads a fresh one.
/**
 * Closed positions restored from disk are only a first paint: an older,
 * capped copy of the history. They are stamped as never fetched, so the first
 * screen that reads them reloads instead of trusting them for the whole
 * stale window of the live query.
 */
const PERSISTED_POSITIONS_UPDATED_AT = 0;

// The shape of the history saved on the phone.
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

// The storage name of one broker + account, like
// "rtx5-trade-history-v1:broker:12345". The broker is lower-case, and both
// parts are made safe to use inside a name.
const buildStorageKey = (brokerId: string, accountLogin: string): string =>
  `${PERSISTED_TRADE_HISTORY_PREFIX}:${encodeURIComponent(brokerId.trim().toLowerCase())}:${encodeURIComponent(accountLogin.trim())}`;

// Sessions whose background download is running now (so it is not started
// twice).
const inFlightPrewarmBySession = new Set<string>();

// JOB 1: read the saved history from the phone and put it into the cache.
// Cache entries that already have data are NOT overwritten (they may be newer).
async function hydratePersistedTradeHistory(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): Promise<void> {
  // The login must be a positive whole number.
  const loginNum = Number(accountLogin);
  if (!Number.isSafeInteger(loginNum) || loginNum <= 0) return;

  // Any error (missing or broken saved data) is ignored; the download follows
  // anyway.
  try {
    // Read the saved text. Stop if there is none, or if the session changed
    // while reading.
    const raw = await AsyncStorage.getItem(buildStorageKey(brokerId, accountLogin));
    if (!raw || !isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    // Turn the text into data. It must be version 1 and for the same broker and
    // account.
    const parsed = JSON.parse(raw) as Partial<PersistedTradeHistorySnapshot>;
    if (
      parsed?.version !== 1 ||
      parsed.brokerId !== brokerId ||
      parsed.accountLogin !== accountLogin
    ) {
      return;
    }

    // The date range the user chose on the History screen (from / to, in ms).
    const prefs = useUserPreferences.getState();
    const { fromMs, toMs } = resolveEffectiveHistoryDateRange(
      prefs.historyRange,
      prefs.historyFromMs,
      prefs.historyToMs,
    );
    // The same range in seconds, as the server expects. For deals the end is
    // rounded up, so the last millisecond is included.
    const posFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const posTo = toMs != null ? Math.floor(toMs / 1000) : undefined;
    const dealsFrom = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
    const dealsTo = toMs != null ? Math.ceil((toMs + 1) / 1000) : undefined;

    // CLOSED TRADES: fill the "all time" cache entry and, if a range is chosen,
    // the entry for that range. Both are stamped as old (see above), so the
    // screen still downloads fresh data.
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

    // DEALS: fill the chart's deals entry, and the History screen's entry
    // (filtered to the chosen range).
    if (Array.isArray(parsed.deals) && parsed.deals.length > 0) {
      // "complete" = the saved list held all deals.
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

    // ORDERS: fill the "all time" entry and, if a range is chosen, the entry for
    // that range.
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

// Helper: save history to the phone. "patch" holds only the parts that
// changed; the other parts are kept from the saved copy. Errors are ignored
// (saving is a bonus, not a must).
async function persistTradeHistorySnapshot(
  brokerId: string,
  accountLogin: string,
  provenance: ActiveBrokerSessionProvenance,
  patch: Partial<Pick<PersistedTradeHistorySnapshot, 'closedPositions' | 'deals' | 'dealsComplete' | 'orders'>>,
): Promise<void> {
  // Session changed: do not save.
  if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
  try {
    // Read the current saved copy (and check the session again after reading).
    const key = buildStorageKey(brokerId, accountLogin);
    const existingRaw = await AsyncStorage.getItem(key);
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const existing = existingRaw
      ? (JSON.parse(existingRaw) as Partial<PersistedTradeHistorySnapshot>)
      : null;

    // Build the new copy: the new parts, else the old parts, else empty. Each
    // list is cut to its maximum size.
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
    // Write it.
    await AsyncStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Best-effort persistence only.
  }
}

// PUBLIC: run JOB 1 only (show the saved history). Used at the start of the
// first data load.
export function hydratePersistedTradeHistorySnapshot(
  brokerId: string,
  accountLogin: string,
  cacheNamespace: string,
  provenance: ActiveBrokerSessionProvenance,
): void {
  // Needs a broker and a login that is a positive whole number.
  const loginNum = Number(accountLogin);
  if (!brokerId || !accountLogin || !Number.isSafeInteger(loginNum) || loginNum <= 0) {
    return;
  }
  // Start it; do not wait for it.
  void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);
}

// PUBLIC: JOB 1 + JOB 2. Used when the first data load has finished.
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

  // A label for this session + tokens. If its download is already running,
  // do nothing.
  const prewarmKey = `${cacheNamespace}:${provenance.credentialGeneration}`;
  if (inFlightPrewarmBySession.has(prewarmKey)) {
    return;
  }
  inFlightPrewarmBySession.add(prewarmKey);

  // Step 1: Ensure persisted snapshot is hydrated into QueryClient immediately.
  void hydratePersistedTradeHistory(brokerId, accountLogin, cacheNamespace, provenance);

  // Step 2: Schedule live background prewarm shortly after bootstrap settles
  // so Quotes/Chart startup frames and initial TCP snapshots stay uncontested.
  // JOB 2 (runs about 120 ms later, when the app is free):
  scheduleIdleWork(() => {
    // The session changed in the meantime: give up, and unmark the session.
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) {
      inFlightPrewarmBySession.delete(prewarmKey);
      return;
    }

    // The chosen date range, in seconds (the same as in JOB 1).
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

    // DOWNLOAD A: deals.
    const dealsPromise = (async () => {
      try {
        let result: DealHistoryResult;
        try {
          // Download all deals, page by page. Each page is shown at once
          // (onProgress) while the rest is still loading.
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
        // If that fails, use the older single request (the first 1000 deals),
        // marked as not complete.
        } catch {
          const fallbackDeals = await dealsApi.getDeals(loginNum, 1000, 0);
          result = {
            deals: fallbackDeals,
            complete: false,
            reason: 'legacy-fallback',
            fullFetchedAt: Date.now(),
          };
        }

        // The session changed: drop the result.
        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        // Put the deals into the chart entry and the History entry, then save a copy
        // on the phone.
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

    // DOWNLOAD B: closed trades of the chosen range. Pages are shown as they
    // arrive.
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
        // The session changed: drop it. Otherwise put it into the cache.
        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        appQueryClient.setQueryData(posKey, closedPositions);
        // Save on the phone only the "all time" list (no date filter).
        if (posFrom === undefined && posTo === undefined) {
          void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
            closedPositions,
          });
        }
      } catch {
        // Silent background warmup.
      }
    })();

    // DOWNLOAD C: order history (it starts after A and B, see below).
    const runOrdersPrewarm = async () => {
      try {
        const orders = await ordersApi.getOrderHistory(loginNum, {
          from: posFrom,
          to: posTo,
        });
        if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
        // Convert each row to the app's order format and put the list in the cache.
        const normalized = orders.map((row) => normalizeOrderHistoryRow(row));
        appQueryClient.setQueryData(
          [...getOrdersByLoginQueryKey(cacheNamespace, loginNum), posFrom, posTo],
          normalized,
        );
        // Save on the phone only the "all time" list.
        if (posFrom === undefined && posTo === undefined) {
          void persistTradeHistorySnapshot(brokerId, accountLogin, provenance, {
            orders: normalized,
          });
        }
      } catch {
        // Silent background warmup.
      }
    };

    // Wait for A and B (whether they worked or not), then run C if the session
    // is still the same. At the very end, unmark the session, so a later load can
    // run again.
    void Promise.allSettled([dealsPromise, positionsPromise]).then(async () => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      await runOrdersPrewarm();
    }).finally(() => {
      inFlightPrewarmBySession.delete(prewarmKey);
    });
  }, { delayMs: 120 });
}

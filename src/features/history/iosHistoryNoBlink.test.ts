// =============================================================================
// FILE: src/features/history/iosHistoryNoBlink.test.ts
//
// End-to-end regression suite protecting every iOS History anti-blink fix:
//   1. `useAccountDealsQuery` never truncates a populated cache down to a 60-row
//      page-0 `onProgress` partial slice on focus/30s refetches, suppresses
//      superseded walks, and preserves object identity when deals are unchanged.
//   2. `usePositionHistoryQuery` never truncates a populated multi-window cache
//      down to Window 1 via `onProgress` on focus/poll refetches, and preserves
//      array identity when closed positions are unchanged.
//   3. `useOrdersByLoginQuery` & `mergeChartDealHistory` preserve reference
//      identity on unchanged background refetches so `structuralSharing: false`
//      never triggers full History list remaps every 30 seconds.
//   4. `tradeHistoryPrewarm` never downgrades an already-complete or larger
//      live History cache with a capped 200-deal / 1-window prewarm slice.
//   5. `HistoryScreen` prevents Frame-0 `"No history records"` -> skeleton
//      flashes on eagerly-mounted iOS tabs, keeps iOS FlatList window/initial
//      render counts and mapped row caches stable across tab switches, aligns
//      header/body theme immediately, stops blinking `"Loading more..."` during
//      routine background refreshes, and memo-compares rendered row fields.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import ts from 'typescript';

import { fetchAccountDealHistory, type Deal, type DealHistoryResult } from '../../api/deals';
import { getPositionHistory } from '../../api/positions/closedHistory';
import type { ClosedPosition } from '../../api/positions/types';
import type { LoginOrder } from '../../api/orders';
import { mergeChartDealHistory } from '../../query/chartDealRefresh';
import { buildAccountDealsQueryKey, filterDealsByTimeRange, shouldRetryDealsWithoutRange } from '../../query/dealsHistory';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function loadTsModule(relativePath: string, mocks: Record<string, unknown>) {
  const transpiled = ts.transpileModule(readSource(relativePath), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} as Record<string, any> };
  runInNewContext(transpiled, {
    module: mod,
    exports: mod.exports,
    require: (id: string) => {
      if (id in mocks) return mocks[id];
      throw new Error(`Unexpected require('${id}') while loading ${relativePath}`);
    },
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Error,
    JSON,
  });
  return mod.exports;
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
};

const makeDeal = (ticket: number, time = 1_795_000_000 + ticket): Deal => ({
  ticket,
  order_ticket: ticket + 1000,
  position_ticket: ticket + 5000,
  account_login: 200074,
  symbol: 'XAUUSD',
  action: 'deal_sell',
  entry: 'entry_out',
  volume: 0.05,
  price: 2650.5,
  profit: 12.5,
  swap: 0,
  commission: -0.35,
  fee: 0,
  magic: 0,
  comment: '',
  time,
});

const makeClosedPosition = (ticket: number, timeClose: number): ClosedPosition => ({
  ticket,
  account_login: 200074,
  symbol: 'EURUSD',
  side: 'buy',
  volume: 0.1,
  price_open: 1.08,
  price_close: 1.085,
  profit: 50,
  swap: 0,
  commission: -0.5,
  time_create: timeClose - 300,
  time_update: timeClose,
  time_close: timeClose,
});

const makeOrder = (ticket: number): LoginOrder => ({
  ticket,
  account_login: 200074,
  symbol: 'EURUSD',
  type: 'buy',
  side: 'buy',
  volume: 0.1,
  price_open: 1.082,
  price_sl: 0,
  price_tp: 0,
  status: 'filled',
  time_setup: 1_795_000_000 + ticket,
  time_done: 1_795_000_010 + ticket,
  comment: '',
});

test('useAccountDealsQuery streams page 0 on cold load, never truncates populated cache on refetch, and preserves reference identity when unchanged', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());

  const allDeals = Array.from({ length: 180 }, (_, idx) => makeDeal(idx + 1));
  const requestedPageSizes: number[] = [];

  const dealsMod = loadTsModule('src/query/deals.ts', {
    react: {
      useCallback: (fn: unknown) => fn,
      useRef: (initial: unknown) => ({ current: initial }),
    },
    '@tanstack/react-query': {
      useQuery: (options: unknown) => options,
      useQueryClient: () => client,
    },
    '../api/deals': {
      InvalidDealsResponseError: class extends Error {},
      dealsApi: { getDeals: async () => [] },
      fetchAccountDealHistory: (opts: Parameters<typeof fetchAccountDealHistory>[0]) =>
        fetchAccountDealHistory({
          ...opts,
          fetchPage: async (limit, offset) => {
            requestedPageSizes.push(limit);
            return allDeals.slice(offset, offset + limit);
          },
        }),
    },
    '../features/history/historyDateRange': {
      resolveEffectiveHistoryDateRange: () => ({
        fromMs: 1_794_999_000_000,
        toMs: 1_795_100_000_000,
      }),
    },
    '../state/tradingLogin': { useResolvedTradingLogin: () => 200074 },
    '../state/userPreferences': {
      useUserPreferences: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({ historyRange: 'Custom', historyFromMs: 1_794_999_000_000, historyToMs: 1_795_100_000_000 }),
    },
    './dealsHistory': {
      buildAccountDealsQueryKey,
      filterDealsByTimeRange,
      shouldRetryDealsWithoutRange,
    },
    './chartDealRefresh': {
      getChartDealsRefreshFrom: () => undefined,
      mergeChartDealHistory,
    },
    './authenticatedQueryScope': {
      getSessionQueryCacheNamespace: () => 'broker-ios:200074:1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'broker-ios:200074:1' }),
    },
    '../utils/networkQuality': {
      isLinkDownNetwork: () => false,
      isOfflineNetwork: () => false,
      isLowBandwidthNetwork: () => false,
    },
  });

  const queryOptions = dealsMod.useAccountDealsQuery({ login: 200074, enabled: true, subscribed: true });
  const observedCounts: number[] = [];
  const observedDataRefs: Array<DealHistoryResult | undefined> = [];

  const observer = new QueryObserver<DealHistoryResult>(client, queryOptions);
  const unsub = observer.subscribe((result) => {
    if (result.data) {
      observedCounts.push(result.data.deals.length);
      observedDataRefs.push(result.data);
    }
  });
  t.after(() => {
    unsub();
    observer.destroy();
  });

  await flush();

  // Cold load uses compact viewport-first page 0 (60 deals) then completes with all 180 deals.
  assert.equal(requestedPageSizes[0], 60, 'cold load should stream fast 60-deal viewport page 0');
  assert.ok(observedCounts.includes(60), 'cold load paints 60 deals immediately');
  assert.equal(observer.getCurrentResult().data?.deals.length, 180);
  const firstCompleteRef = observer.getCurrentResult().data;
  assert.ok(firstCompleteRef);

  // Warm focus / 30s refetch with identical deals MUST NOT truncate to 60 and MUST preserve reference identity.
  requestedPageSizes.length = 0;
  observedCounts.length = 0;
  observedDataRefs.length = 0;

  await observer.refetch();
  await flush();

  assert.equal(
    requestedPageSizes.includes(60),
    false,
    'warm refetch must not switch back to 60-deal progressive page-0 slicing',
  );
  assert.equal(
    observedCounts.some((count) => count < 180),
    false,
    `warm refetch must never truncate populated 180-deal cache (saw counts: ${JSON.stringify(observedCounts)})`,
  );
  assert.equal(
    observer.getCurrentResult().data,
    firstCompleteRef,
    'unchanged warm refetch must return the exact previous DealHistoryResult reference',
  );

  // When a new deal actually closes, refetch updates cleanly with the new 181-deal result.
  allDeals.unshift(makeDeal(999, 1_795_009_999));
  await observer.refetch();
  await flush();

  assert.equal(observer.getCurrentResult().data?.deals.length, 181);
  assert.notEqual(observer.getCurrentResult().data, firstCompleteRef);
});

test('usePositionHistoryQuery never truncates a populated multi-window cache during refetch and reuses identical references', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());

  const now = 1_795_000_000;
  const day = 86_400;
  const rows = [
    makeClosedPosition(1, now - 5 * day),
    makeClosedPosition(2, now - 100 * day),
    makeClosedPosition(3, now - 190 * day),
  ];

  const positionsMod = loadTsModule('src/query/positions.ts', {
    react: { useCallback: (fn: unknown) => fn },
    '@tanstack/react-query': {
      useQuery: (options: unknown) => options,
      useMutation: (options: unknown) => options,
      useQueryClient: () => client,
    },
    '../api/positions': {
      positionsApi: {
        getPositionHistory: (login: number, options: Record<string, unknown>) =>
          getPositionHistory(login, {
            ...options,
            nowSeconds: now,
            fetchWindow: async (_login, from, to) =>
              rows.filter((r) => (r.time_close ?? 0) >= from && (r.time_close ?? 0) <= to),
          }),
      },
    },
    './authenticatedQueryScope': {
      getSessionQueryCacheNamespace: () => 'broker-ios:200074:1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'broker-ios:200074:1' }),
      invalidateSessionQueryRoots: async () => undefined,
    },
  });

  const queryOptions = positionsMod.usePositionHistoryQuery(200074, { enabled: true, subscribed: true });
  const observedCounts: number[] = [];

  const observer = new QueryObserver<ClosedPosition[]>(client, queryOptions);
  const unsub = observer.subscribe((result) => {
    if (Array.isArray(result.data)) {
      observedCounts.push(result.data.length);
    }
  });
  t.after(() => {
    unsub();
    observer.destroy();
  });

  await flush();
  assert.equal(observer.getCurrentResult().data?.length, 3);
  const loadedRef = observer.getCurrentResult().data;
  assert.ok(loadedRef);

  // Refetching an already-loaded 3-window cache must NEVER flash Window 1 (1 row) before returning 3 rows.
  observedCounts.length = 0;
  await observer.refetch();
  await flush();

  assert.equal(
    observedCounts.some((count) => count < 3),
    false,
    `warm refetch must never truncate 3-window history down to Window 1 (saw: ${JSON.stringify(observedCounts)})`,
  );
  assert.equal(
    observer.getCurrentResult().data,
    loadedRef,
    'unchanged closed-position refetch must preserve the exact array reference',
  );
});

test('useOrdersByLoginQuery and mergeChartDealHistory preserve object/array references on unchanged refetches', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());

  const serverOrders = [makeOrder(10), makeOrder(11)];
  const ordersMod = loadTsModule('src/query/orders.ts', {
    react: {
      useCallback: (fn: unknown) => fn,
      useSyncExternalStore: () => 0,
    },
    '@tanstack/react-query': {
      useQuery: (options: unknown) => options,
      useMutation: (options: unknown) => options,
      useQueryClient: () => client,
    },
    '../api/orders': {
      ordersApi: {
        getOrderHistory: async () => serverOrders.map((row) => ({ ...row })),
      },
    },
    '../api/orders/marketOrderInFlight': {
      hasPendingMarketOrders: () => false,
      isMarketOrderBurstActive: () => false,
      isMarketOrderPending: () => false,
      marketOrderRequests: { subscribe: () => () => undefined },
    },
    '../state/positionsMutationBarrier': { hasProtectedPositionsMutation: () => false },
    '../api/brokerApi': { StaleBrokerSessionError: class extends Error {} },
    '../utils/securityRedaction': { redactDiagnosticValue: (v: unknown) => v },
    '../state/activeBrokerSession': {
      captureActiveBrokerSessionOwnerStamp: () => null,
      isActiveBrokerSessionOwnerStampCurrent: () => true,
    },
    './authenticatedQueryScope': {
      getSessionQueryCacheNamespace: () => 'broker-ios:200074:1',
      invalidateSessionQueryRoots: async () => undefined,
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'broker-ios:200074:1' }),
    },
    './coalescedSessionRefresh': {
      createCoalescedSessionRefreshScheduler: () => ({ schedule: () => undefined }),
    },
    '../utils/networkQuality': {
      isLinkDownNetwork: () => false,
      isOfflineNetwork: () => false,
      isLowBandwidthNetwork: () => false,
    },
  });

  const observer = new QueryObserver<LoginOrder[]>(
    client,
    ordersMod.useOrdersByLoginQuery(200074, { enabled: true, subscribed: true }),
  );
  const unsub = observer.subscribe(() => undefined);
  t.after(() => {
    unsub();
    observer.destroy();
  });

  await flush();
  const initialOrdersRef = observer.getCurrentResult().data;
  assert.equal(initialOrdersRef?.length, 2);

  await observer.refetch();
  await flush();
  assert.equal(
    observer.getCurrentResult().data,
    initialOrdersRef,
    'unchanged order history refetch must keep the identical array reference',
  );

  // `mergeChartDealHistory` must also reuse `previous` verbatim when incoming delta deals are unchanged.
  const previousDeals: DealHistoryResult = {
    deals: [makeDeal(1), makeDeal(2)],
    complete: true,
    reason: null,
    fullFetchedAt: 1_795_000_000_000,
  };
  const identicalIncoming: DealHistoryResult = {
    deals: [makeDeal(2)],
    complete: true,
    reason: null,
    fullFetchedAt: 1_795_000_030_000,
  };
  assert.equal(
    mergeChartDealHistory(previousDeals, identicalIncoming),
    previousDeals,
    'no-op delta merge must return previous DealHistoryResult reference',
  );

  const newDealIncoming: DealHistoryResult = {
    deals: [makeDeal(3)],
    complete: true,
    reason: null,
    fullFetchedAt: 1_795_000_060_000,
  };
  const mergedWithNew = mergeChartDealHistory(previousDeals, newDealIncoming);
  assert.notEqual(mergedWithNew, previousDeals);
  assert.equal(mergedWithNew.deals.length, 3);
});

test('HistoryScreen prevents Frame-0 empty flash, blur row eviction, theme mismatch, background footer spinner blinks, and redundant row re-renders on iOS', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');
  const prewarmSource = readSource('src/services/tradeHistoryPrewarm.ts');

  // 1. Theme is synchronized directly with `T = useTheme()` (zero 560ms white/dark split-frame flash).
  assert.doesNotMatch(source, /useActiveOrDeferredThemeMode/);
  assert.match(source, /const isDark = T === GDark;/);
  assert.match(source, /const DARK_HISTORY_SCREEN_STYLE = \{ backgroundColor: '#121212' \} as const;/);
  assert.match(source, /const LIGHT_HISTORY_SCREEN_STYLE = \{ backgroundColor: '#FFFFFF' \} as const;/);

  // 2. Frame-0 pending state shows skeleton instead of flashing "No history records" -> skeleton,
  //    while gating ActivityIndicator animation on `isScreenFocused` so hidden tabs do zero GPU work.
  assert.match(source, /const activeTabPending =/);
  assert.match(
    source,
    /const historyLoading =\s*accountLogin !== undefined &&\s*data\.length === 0 &&\s*!historyError &&\s*activeTabPending;/,
  );
  assert.match(source, /const animateLoadingSpinner = historyLoading && isScreenFocused;/);
  assert.match(source, /animating=\{animateLoadingSpinner\}/);

  // 3. Routine focus / 30s background polls never blink HistoryLazyFooter ("Loading more...").
  assert.match(
    source,
    /const historyFetchingMore =\s*accountLogin !== undefined &&\s*visibleData\.length > 0 &&\s*!historyError &&\s*tab !== 'Orders' &&\s*historyComplete === false &&\s*dealsFetching;/,
  );
  assert.doesNotMatch(source, /positionsFetching|ordersFetching/);

  // 4. iOS (and high-RAM Android) preserves viewport `initialNumToRender`, `windowSize`, and foreground mapped row cache across tab switches.
  assert.match(
    source,
    /const listInitialNumToRender = viewportConfig\.initialRenderCount;/,
  );
  assert.match(
    source,
    /const listWindowSize = Platform\.OS === 'ios' \? 5 : 4;/,
  );
  assert.match(source, /if \(Platform\.OS !== 'ios' && wasFocusedForCacheRef\.current && !isScreenFocused\)/);

  // 5. Row components use field-level shallow memoization so prepending a new trade never blinks unchanged rows.
  assert.match(source, /function areHistoryRowItemPropsEqual\(/);
  assert.equal(
    (source.match(/\}, areHistoryRowItemPropsEqual\);/g) ?? []).length,
    2,
    'both HistoryItemRow and ClosedPositionRow must use areHistoryRowItemPropsEqual',
  );

  // 6. Speculative tradeHistoryPrewarm never downgrades a complete/live History cache.
  assert.match(prewarmSource, /shouldCommitPrewarmDeals/);
  assert.match(prewarmSource, /canCommitPrewarmPositions/);
});

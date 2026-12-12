// ============================================================================
// FILE: src/query/positionHistoryFreshness.test.ts
// PURPOSE: Behavioral and source-contract test suite for closed-position
//          history caching (`usePositionHistoryQuery`) and stale-aware refresh
//          (`useRefetchStalePositionHistory`). Verifies that screen re-entry
//          reuses cached history unless invalidated or expired, healthy polling
//          stays slow (5 minutes) to avoid flooding the server journal while
//          failed loads retry in 30 seconds, superseded multi-window walks stop
//          early, and disk-restored snapshots are stamped `updatedAt: 0` so the
//          first screen open fetches live rows.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test, { type TestContext } from 'node:test';
import ts from 'typescript';
import { QueryClient, QueryObserver, environmentManager } from '@tanstack/react-query';

import { getPositionHistory, type PositionHistoryOptions } from '../api/positions/closedHistory';
import type { ClosedPosition } from '../api/positions/types';

/**
 * Closed-position history freshness, exercised with the real query library.
 *
 * Every history request is journaled by the gateway ("Position history
 * loaded") and one load walks several from/to windows, so the query must not
 * reload on a timer or on screen re-entry. It reloads when something could
 * have changed: an invalidation (a close), a failed load, or disk data that
 * was never fetched in this session.
 */
const NAMESPACE = 'broker-a:42:1:test-nonce';
const LOGIN = 42;
const MINUTE = 60_000;

// Transpiles and evaluates a TypeScript source file in an isolated VM context with custom `require` stubs.
const loadModule = (path: string, requireModule: (name: string) => unknown): Record<string, any> => {
  const exports: Record<string, any> = {};
  runInNewContext(
    ts.transpileModule(readFileSync(resolve(process.cwd(), path), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText,
    { exports, require: requireModule },
  );

  return exports;
};

// Drains 4 microtask/immediate turns so async query observer updates settle.
const flush = async () => {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise<void>((done) => setImmediate(done));
  }
};

// Builds a minimal closed position stub for a given ticket number.
const closed = (ticket: number) => ({ ticket, symbol: 'XAUUSD', side: 'buy', volume: 0.01, time_close: 1_794_000_000 + ticket });

/** Rows parsed inside the sandbox have another realm's prototypes; compare plain copies. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// Mounts a real TanStack `QueryClient` with mocked timers and transpiled `positions.ts` + `positionHistoryRefresh.ts`.
function mount(t: TestContext) {
  // Timers are scheduled only in a client runtime, as on the phone.
  environmentManager.setIsServer(() => false);
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: 1_794_392_000_000 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const observers: Array<QueryObserver<any, any, any, any, any>> = [];
  t.after(() => {
    observers.forEach((observer) => observer.destroy());
    client.clear();
    environmentManager.setIsServer(() => true);
  });

  let loads = 0;
  let nextLoadFails = false;
  let liveRows = [closed(1), closed(2)];
  let holdLoads = false;
  const heldLoads: Array<() => void> = [];
  let historyLoader: ((login: number, options: PositionHistoryOptions) => Promise<unknown>) | null = null;
  const reactQuery = {
    useQuery: (options: unknown) => options,
    useMutation: (options: unknown) => options,
    useQueryClient: () => client,
  };

  const queryScope = {
    useActiveBrokerQuerySession: () => ({ cacheNamespace: NAMESPACE }),
    getSessionQueryCacheNamespace: () => NAMESPACE,
    runSessionBoundQuery: (_namespace: string, request: () => Promise<unknown>) => request(),
    invalidateSessionQueryRoots: async () => {},
  };

  const positions = loadModule('src/query/positions.ts', (name) => {
    if (name === 'react') return { useCallback: (callback: unknown) => callback };
    if (name === '@tanstack/react-query') return reactQuery;
    if (name === '../api/positions') {
      return {
        positionsApi: {
          getPositionHistory: async (login: number, options: PositionHistoryOptions) => {
            if (historyLoader) return historyLoader(login, options);
            loads += 1;
            if (holdLoads) await new Promise<void>((release) => heldLoads.push(release));
            if (nextLoadFails) {
              nextLoadFails = false;
              throw new Error('HTTP Error: 503');
            }

            return liveRows;
          },
        },
      };
    }

    if (name === './authenticatedQueryScope') return queryScope;
    throw new Error(`Unexpected dependency: ${name}`);
  });

  const refresh = loadModule('src/query/positionHistoryRefresh.ts', (name) => {
    if (name === 'react') return { useCallback: (callback: unknown) => callback };
    if (name === '@tanstack/react-query') return reactQuery;
    if (name === './authenticatedQueryScope') return queryScope;
    if (name === './positions') return positions;
    throw new Error(`Unexpected dependency: ${name}`);
  });

  /** A screen starts reading the history (chart, History tab, ...). */
  const openScreen = (options: Record<string, unknown> = {}) => {
    const observer = new QueryObserver(client, positions.usePositionHistoryQuery(LOGIN, { enabled: true, ...options }));
    observers.push(observer);
    const close = observer.subscribe(() => {});

    return { observer, close };
  };

  return {
    client,
    positions,
    openScreen,
    loads: () => loads,
    failNextLoad: () => { nextLoadFails = true; },
    setLiveRows: (rows: ReturnType<typeof closed>[]) => { liveRows = rows; },
    holdLoads: () => { holdLoads = true; },
    releaseLoads: () => {
      holdLoads = false;
      heldLoads.splice(0).forEach((release) => release());
    },

    /** Replaces the counting stub with a real loader (e.g. the window walker). */
    setLoader: (loader: (login: number, options: PositionHistoryOptions) => Promise<unknown>) => { historyLoader = loader; },

    /** What the chart calls after a finished order and on focus. */
    refetchIfStale: refresh.useRefetchStalePositionHistory() as () => Promise<void>,
    advance: async (ms: number) => {
      t.mock.timers.tick(ms);
      await flush();
    },
  };
}

// Verify that re-entering a screen within the 5-minute window reuses cache, while invalidation or age > 5m reloads.
test('re-entering a screen reuses the history; only a close or real age reloads it', async (t) => {
  const history = mount(t);

  const chart = history.openScreen();
  await flush();
  assert.equal(history.loads(), 1, 'the first screen loads the history once');
  chart.close();

  // Leave and come back well past the old 15 s window: no second walk.
  await history.advance(4 * MINUTE);
  const chartAgain = history.openScreen();
  await flush();
  assert.equal(history.loads(), 1);
  chartAgain.close();

  // A close invalidates the root while no screen is open: nothing is fetched
  // in the background, and the next screen reloads at once.
  await history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] });
  await flush();
  assert.equal(history.loads(), 1);
  const historyTab = history.openScreen();
  await flush();
  assert.equal(history.loads(), 2);

  // A close while a screen is open reloads immediately.
  await history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] }, { cancelRefetch: true });
  await flush();
  assert.equal(history.loads(), 3);
  historyTab.close();

  // With no signal at all, data older than the safety window is reloaded.
  await history.advance(5 * MINUTE + 1_000);
  history.openScreen();
  await flush();
  assert.equal(history.loads(), 4);
});

// Verify the poll interval is 5 minutes when healthy and 30 seconds after an error.
test('the safety-net poll is slow while healthy and fast only after a failed load', async (t) => {
  const history = mount(t);
  const { POSITION_HISTORY_FALLBACK_POLL_MS, POSITION_HISTORY_RETRY_POLL_MS } = history.positions;
  assert.equal(POSITION_HISTORY_FALLBACK_POLL_MS, 5 * MINUTE);
  assert.equal(POSITION_HISTORY_RETRY_POLL_MS, 30_000);

  history.openScreen();
  await flush();
  assert.equal(history.loads(), 1);

  // The old cadence was one multi-request walk every 30 s.
  await history.advance(POSITION_HISTORY_FALLBACK_POLL_MS - 1);
  assert.equal(history.loads(), 1, 'no poll before the safety-net interval');
  await history.advance(1);
  assert.equal(history.loads(), 2, 'the safety-net poll still runs');

  // A failed walk may have cached only some windows: retry quickly.
  history.failNextLoad();
  await history.advance(POSITION_HISTORY_FALLBACK_POLL_MS);
  assert.equal(history.loads(), 3);
  await history.advance(POSITION_HISTORY_RETRY_POLL_MS - 1);
  assert.equal(history.loads(), 3);
  await history.advance(1);
  assert.equal(history.loads(), 4, 'the failed load is retried after 30 s');

  // Healthy again: back to the slow cadence.
  await history.advance(POSITION_HISTORY_RETRY_POLL_MS * 4);
  assert.equal(history.loads(), 4);
  await history.advance(POSITION_HISTORY_FALLBACK_POLL_MS - POSITION_HISTORY_RETRY_POLL_MS * 4);
  assert.equal(history.loads(), 5);
});

// Verify explicit `refetchInterval` and `staleTime` overrides win, and disabled queries never poll.
test('a caller interval still wins, and a disabled history query never polls', (t) => {
  const { positions } = mount(t);
  const optionsFor = (login: number | undefined, options?: Record<string, unknown>) =>
    positions.usePositionHistoryQuery(login, options);

  assert.equal(typeof optionsFor(LOGIN).refetchInterval, 'function');
  assert.equal(optionsFor(LOGIN, { refetchInterval: false }).refetchInterval, false);
  assert.equal(optionsFor(LOGIN, { refetchInterval: 1_234 }).refetchInterval, 1_234);
  assert.equal(optionsFor(LOGIN, { enabled: false }).refetchInterval, false);
  assert.equal(optionsFor(undefined).refetchInterval, false);

  // The Journal's own bounded query keeps its explicit stale window.
  assert.equal(optionsFor(LOGIN, { staleTime: 1_000 }).staleTime, 1_000);
  assert.equal(optionsFor(LOGIN).staleTime, positions.POSITION_HISTORY_FALLBACK_POLL_MS);
  assert.equal(positions.resolvePositionHistoryPollMs(true), 30_000);
  assert.equal(positions.resolvePositionHistoryPollMs(false), 5 * MINUTE);
});

// Verify `useRefetchStalePositionHistory` reloads only stale/invalidated active queries and joins in-flight loads.
test('the chart refresh after an order or on focus reloads history only when it may have changed', async (t) => {
  const history = mount(t);
  const chart = history.openScreen();
  await flush();
  assert.equal(history.loads(), 1);

  // Orders that open positions close nothing, so there is nothing to reload.
  // The chart used to force a full walk after every order and every focus.
  for (let order = 0; order < 5; order += 1) await history.refetchIfStale();
  await flush();
  assert.equal(history.loads(), 1);

  // A close invalidates the root and the open chart reloads once. The order
  // refresh that follows joins that load instead of starting a second walk.
  history.holdLoads();
  void history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] }, { cancelRefetch: true });
  await flush();
  assert.equal(history.loads(), 2);
  void history.refetchIfStale();
  void history.refetchIfStale();
  await flush();
  assert.equal(history.loads(), 2, 'an in-flight load is joined, not restarted');
  history.releaseLoads();
  await flush();
  await history.refetchIfStale();
  assert.equal(history.loads(), 2, 'current again once the close has been loaded');

  // A failed load leaves the cache suspect: the next refresh retries it.
  history.failNextLoad();
  await history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] });
  await flush();
  assert.equal(history.loads(), 3);
  await history.refetchIfStale();
  await flush();
  assert.equal(history.loads(), 4);
  await history.refetchIfStale();
  assert.equal(history.loads(), 4);

  // A chart that is not on screen is never reloaded in the background, even
  // when a close happened meanwhile; it reloads when it is opened again.
  chart.close();
  await history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] });
  await history.refetchIfStale();
  await flush();
  assert.equal(history.loads(), 4);
  history.openScreen();
  await flush();
  assert.equal(history.loads(), 5);
});

// Verify that when a new refetch supersedes an in-flight multi-window walk, `isSuperseded` stops the old walk.
test('a refetch that replaces a running load stops the old walk and keeps the newer rows', async (t) => {
  const history = mount(t);
  const now = 1_794_392_000;
  const day = 86_400;
  const closedAt = (ticket: number, timeClose: number): ClosedPosition => ({
    ticket,
    account_login: LOGIN,
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.01,
    price_open: 4000,
    price_close: 4001,
    profit: 1,
    swap: 0,
    time_create: timeClose - 60,
    time_update: timeClose,
    time_close: timeClose,
  });

  // Rows in the first two 90-day windows: a full walk is 4 requests.
  let gatewayRows = [closedAt(1, now - 10 * day), closedAt(2, now - 100 * day)];
  const requestsByWalk: number[] = [];
  let releaseHeldRequest: (() => void) | null = null;

  // The real window walker behind the real query options, with a fake gateway.
  history.setLoader((login, options) => {
    const walk = requestsByWalk.push(0) - 1;

    return getPositionHistory(login, {
      ...options,
      nowSeconds: now,
      fetchWindow: async (_login, from, to) => {
        requestsByWalk[walk] += 1;

        // Hold the first walk inside its second request.
        if (walk === 0 && requestsByWalk[walk] === 2) {
          await new Promise<void>((release) => { releaseHeldRequest = release; });
        }

        return gatewayRows.filter((record) => (record.time_close ?? 0) >= from && (record.time_close ?? 0) <= to);
      },
    });
  });

  const tickets = () => (history.client.getQueryData(history.positions.getPositionHistoryQueryKey(NAMESPACE, LOGIN)) as ClosedPosition[])
    .map((record) => record.ticket);

  history.openScreen();
  await flush();
  assert.deepEqual(requestsByWalk, [2], 'the first walk is waiting on its second window');
  assert.deepEqual(tickets(), [1], 'its first window is already on screen');

  // A position closes: the invalidation replaces the running load.
  gatewayRows = [closedAt(3, now - day), ...gatewayRows];
  void history.client.invalidateQueries({ queryKey: ['positionHistory', NAMESPACE] }, { cancelRefetch: true });
  await flush();
  assert.deepEqual(requestsByWalk, [2, 4], 'the new walk ran to completion');
  assert.deepEqual(tickets(), [3, 1, 2]);

  // The old walk's request returns late. It must not send its remaining
  // windows, and its pre-close rows must not overwrite the newer result.
  assert.ok(releaseHeldRequest);
  (releaseHeldRequest as () => void)();
  await flush();
  assert.deepEqual(requestsByWalk, [2, 4], 'the replaced walk sent nothing more');
  assert.deepEqual(tickets(), [3, 1, 2], 'the close stays on screen');
  const state = history.client.getQueryState(history.positions.getPositionHistoryQueryKey(NAMESPACE, LOGIN));
  assert.equal(state?.status, 'success');
  assert.equal(state?.fetchStatus, 'idle');
});

// Verify `ChartScreen.native.tsx` uses `useRefetchStalePositionHistory()` instead of forced `refetch`.
test('the chart uses the stale-aware refresh instead of a forced closed-history refetch', () => {
  const chartSource = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  assert.match(
    chartSource,
    /const \{ data: closedPositionsData \} = usePositionHistoryQuery\(accountLogin, \{\s*enabled: chartRuntimeActive,(?:\s*subscribed: chartRuntimeActive,)?\s*\}\);/,
  );

  assert.match(chartSource, /const refetchClosedPositions = useRefetchStalePositionHistory\(\);/);
  assert.doesNotMatch(chartSource, /refetch: refetchClosedPositions/);

  // Both automatic chart refreshes still cover closed positions through it.
  assert.match(
    chartSource,
    /chartTradeResultRefreshScheduler\.schedule\([\s\S]*?Promise\.allSettled\(\[\s*refetchClosedPositions\(\),/,
  );

  assert.match(
    chartSource,
    /const refreshShowOnChartSources = useCallback\(\(\) => \{[\s\S]*?void refetchClosedPositions\(\);/,
  );

  const refreshSource = readFileSync(resolve(process.cwd(), 'src/query/positionHistoryRefresh.ts'), 'utf8');
  assert.match(
    refreshSource,
    /\{ queryKey: \[POSITION_HISTORY_KEY, cacheNamespace\], type: 'active', stale: true \},\s*\{ cancelRefetch: false \},/,
  );
});

// Verify that rows hydrated from disk by `tradeHistoryPrewarm.ts` have `dataUpdatedAt === 0` so the first screen mount fetches fresh rows.
test('rows restored from disk are a first paint only: the first screen that reads them reloads', async (t) => {
  const history = mount(t);
  const persisted = [closed(900)];
  history.setLiveRows([closed(901), closed(900)]);
  const rangeFromMs = 1_794_000_000_000;
  const rangeToMs = 1_794_392_000_000;

  const prewarm = loadModule('src/services/tradeHistoryPrewarm.ts', (name) => {
    const modules: Record<string, unknown> = {
      '@react-native-async-storage/async-storage': {
        // A default import: the transpiled module reads `.default` as is.
        __esModule: true,
        default: {
          getItem: async (key: string) => (key === 'rtx5-trade-history-v1:broker-a:42'
            ? JSON.stringify({
              version: 1,
              brokerId: 'broker-a',
              accountLogin: String(LOGIN),
              savedAt: 1_794_300_000_000,
              closedPositions: persisted,
              deals: [],
              dealsComplete: true,
              orders: [],
            })
            : null),
          setItem: async () => {},
        },
      },
      '../api/deals': { fetchAccountDealHistory: async () => ({ deals: [] }), dealsApi: {} },
      '../api/orders/orderHistory': { normalizeOrderHistoryRow: (row: unknown) => row },
      '../api/orders': { ordersApi: {} },
      '../api/positions': { positionsApi: {} },
      '../features/history/historyDateRange': {
        resolveEffectiveHistoryDateRange: () => ({ fromMs: rangeFromMs, toMs: rangeToMs }),
      },
      '../query/deals': { getChartDealsQueryKey: (...parts: unknown[]) => ['chartDeals', ...parts] },
      '../query/dealsHistory': {
        buildAccountDealsQueryKey: (...parts: unknown[]) => ['accountDeals', ...parts],
        filterDealsByTimeRange: (deals: unknown[]) => deals,
      },
      '../query/orders': { getOrdersByLoginQueryKey: (...parts: unknown[]) => ['ordersByLogin', ...parts] },
      '../query/positions': history.positions,
      '../state/activeBrokerSession': { isActiveBrokerSessionProvenanceCurrent: () => true },
      '../state/providers/AppProviders': { appQueryClient: history.client },
      '../state/userPreferences': {
        useUserPreferences: { getState: () => ({ historyRange: 'custom', historyFromMs: rangeFromMs, historyToMs: rangeToMs }) },
      },
      '../utils/startupScheduler': { scheduleIdleWork: () => {} },
    };

    assert.ok(name in modules, `unexpected import: ${name}`);
    return modules[name];
  });

  prewarm.hydratePersistedTradeHistorySnapshot('broker-a', String(LOGIN), NAMESPACE, {});
  await flush();

  const allTimeKey = history.positions.getPositionHistoryQueryKey(NAMESPACE, LOGIN);
  const rangedKey = history.positions.getPositionHistoryQueryKey(
    NAMESPACE, LOGIN, undefined, undefined, Math.floor(rangeFromMs / 1000), Math.floor(rangeToMs / 1000),
  );

  for (const key of [allTimeKey, rangedKey]) {
    assert.deepEqual(plain(history.client.getQueryData(key)), persisted, 'the snapshot is available for the first paint');
    assert.equal(history.client.getQueryState(key)?.dataUpdatedAt, 0, 'and is stamped as never fetched');
  }

  assert.equal(history.loads(), 0, 'restoring from disk fetches nothing by itself');

  // The chart opens seconds after startup: it paints the snapshot and reloads.
  const chart = history.openScreen();
  assert.deepEqual(plain(chart.observer.getCurrentResult().data), persisted);
  await flush();
  assert.equal(history.loads(), 1);
  assert.deepEqual(plain(history.client.getQueryData(allTimeKey)), [closed(901), closed(900)]);

  // The History tab reads the ranged copy: same rule.
  history.openScreen({ from: Math.floor(rangeFromMs / 1000), to: Math.floor(rangeToMs / 1000) });
  await flush();
  assert.equal(history.loads(), 2);

  // Contrast: data stamped "now" (the old behaviour) is trusted for the whole
  // stale window, which is why the snapshot needs its own stamp.
  const otherLoginKey = history.positions.getPositionHistoryQueryKey(NAMESPACE, 43);
  history.client.setQueryData(otherLoginKey, persisted);
  const otherScreen = new QueryObserver(history.client, history.positions.usePositionHistoryQuery(43, { enabled: true }));
  const closeOther = otherScreen.subscribe(() => {});
  await flush();
  assert.equal(history.loads(), 2, 'freshly stamped data is not reloaded on mount');
  closeOther();
  otherScreen.destroy();
});

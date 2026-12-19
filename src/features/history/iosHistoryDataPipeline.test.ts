// =============================================================================
// FILE: src/features/history/iosHistoryDataPipeline.test.ts
//
// WHAT THIS FILE TESTS:
//   End-to-end regression tests for the iOS History data pipeline covering:
//   1. TanStack Query `onlineManager` does not pause History queries on flaky
//      iOS NetInfo `isInternetReachable: false` or indeterminate `isConnected: null`
//      probes, and live HTTP success (`reportNetworkSuccess`) immediately heals
//      `onlineManager` after genuine link-down (`isConnected: false`).
//   2. AppProviders' iOS scroll-pause `notifyManager` scheduler re-subscribes
//      and drains all queued History observer notifications across overlapping
//      scroll gestures and interrupted multi-batch drains instead of stranding
//      them indefinitely.
//   3. `recoverLifecycleAbortedActiveQueries` automatically re-fetches active
//      History queries aborted by an iOS `AppState === 'inactive'` suspension
//      (or stranded pending/idle without data after `cancelQueries`), without
//      refetching healthy cached queries or non-abort server errors.
//   4. `useResolvedTradingLogin` reacts to `subscribeActiveBrokerSession` so
//      eagerly-mounted iOS History tabs immediately observe session login switches.
//   5. `tradeHistoryPrewarm` aligns ranged account-deals query keys with
//      `useAccountDealsQuery` (`Math.floor(toMs / 1000)`) and uses
//      `isLinkDownNetwork` so flaky iOS reachability probes never skip prewarm.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import ts from 'typescript';

import { buildAccountDealsQueryKey, filterDealsByTimeRange } from '../../query/dealsHistory';
import {
  __resetNetworkQualityForTests,
  isLinkDownNetwork,
  isOfflineNetwork,
  reportNetworkSuccess,
  subscribeNetworkQuality,
  updateNetworkQualityFromNetInfo,
} from '../../utils/networkQuality';
import {
  createLifecycleAbortError,
  isAbortOrLifecycleSuspensionError,
  setTimedFetchBackgroundSuspended,
} from '../../utils/apiLatency';

function loadTsModule(
  relativePath: string,
  mocks: Record<string, unknown>,
  extraGlobals: Record<string, unknown> = {},
) {
  const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} as Record<string, unknown> };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (id: string) => {
      if (id in mocks) return mocks[id];
      throw new Error(`Unexpected require('${id}') while loading ${relativePath}`);
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval: ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const handle = setInterval(fn, ms, ...args);
      (handle as { unref?: () => void }).unref?.();
      return handle;
    }) as typeof setInterval,
    clearInterval,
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
    WeakMap,
    Error,
    JSON,
    URL,
    URLSearchParams,
    encodeURIComponent,
    ...extraGlobals,
  };
  runInNewContext(transpiled, sandbox, { filename: relativePath });
  return mod.exports;
}

function loadAppProvidersInIosSandbox(overrides?: {
  onSetScheduler?: (scheduler: (cb: () => void) => void) => void;
  isIosScrollPaused?: () => boolean;
  subscribeIosScrollPause?: (listener: (paused: boolean) => void) => () => void;
  requestAnimationFrame?: (cb: () => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  netInfoAddEventListener?: (cb: (state: Record<string, unknown>) => void) => () => void;
  netInfoFetch?: () => Promise<Record<string, unknown>>;
  appStateAddEventListener?: (type: string, cb: (state: string) => void) => { remove: () => void };
}) {
  let capturedScheduler: ((cb: () => void) => void) | null = null;
  let capturedOnlineListener: ((setOnline: (online?: boolean) => void) => (() => void) | undefined) | null = null;
  const effects: Array<() => void | (() => void)> = [];

  const mockNotifyManager = {
    setScheduler: (scheduler: (cb: () => void) => void) => {
      capturedScheduler = scheduler;
      overrides?.onSetScheduler?.(scheduler);
    },
  };
  const mockOnlineManager = {
    setEventListener: (
      setup: (setOnline: (online?: boolean) => void) => (() => void) | undefined,
    ) => {
      capturedOnlineListener = setup;
    },
  };
  const mockFocusManager = {};

  const appStateListeners = new Map<string, Array<(state: string) => void>>();
  const mockAppState = {
    currentState: 'active',
    addEventListener: (type: string, cb: (state: string) => void) => {
      if (overrides?.appStateAddEventListener) {
        return overrides.appStateAddEventListener(type, cb);
      }
      const list = appStateListeners.get(type) ?? [];
      list.push(cb);
      appStateListeners.set(type, list);
      return {
        remove: () => {
          const current = appStateListeners.get(type);
          if (current) {
            appStateListeners.set(
              type,
              current.filter((entry) => entry !== cb),
            );
          }
        },
      };
    },
  };

  const exported = loadTsModule(
    'src/state/providers/AppProviders.tsx',
    {
      react: {
        useEffect: (fn: () => void | (() => void)) => {
          effects.push(fn);
        },
        createElement: () => null,
      },
      'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
      'react-native': {
        Platform: { OS: 'ios' },
        AppState: mockAppState,
      },
      '@react-native-community/netinfo': {
        __esModule: true,
        default: {
          addEventListener: overrides?.netInfoAddEventListener ?? (() => () => undefined),
          fetch: overrides?.netInfoFetch ?? (async () => ({ isConnected: true, isInternetReachable: true })),
        },
      },
      '@tanstack/react-query': {
        focusManager: mockFocusManager,
        notifyManager: mockNotifyManager,
        onlineManager: mockOnlineManager,
        QueryClient,
        QueryClientProvider: () => null,
      },
      'react-native-gesture-handler': { GestureHandlerRootView: () => null },
      'react-native-safe-area-context': {
        SafeAreaProvider: () => null,
        initialWindowMetrics: null,
      },
      '../../utils/interactionLifecycle': {
        bindNativeInteractionLifecycle: () => () => undefined,
      },
      './nativeQueryFocus': {
        bindNativeQueryFocus: () => () => undefined,
      },
      '../../utils/iosScrollPauseState': {
        isIosScrollPaused: overrides?.isIosScrollPaused ?? (() => false),
        subscribeIosScrollPause: overrides?.subscribeIosScrollPause ?? (() => () => undefined),
      },
      '../../utils/loopbackBridgeReady': {
        abortInFlightLoopbackBridgeReadyProbe: () => {},
      },
      '../../ui/components/AndroidKeyboardInsetHost': {
        AndroidKeyboardInsetHost: () => null,
      },
      '../../ui/components/androidKeyboardGlideState': {
        deferUntilAndroidKeyboardGlideSettled: () => false,
      },
      '../../utils/apiLatency': {
        abortAllInFlightTimedFetches: () => 0,
        abortInFlightSuspendableTimedFetches: () => 0,
        isAbortOrLifecycleSuspensionError,
        isTimedFetchBackgroundSuspended: () => false,
        isTimedFetchOtaReloadQuiesced: () => false,
        setTimedFetchBackgroundSuspended,
      },
      '../../api/binaryTcpOrderClient': {
        resetBinaryOrderFastLaneSocket: () => undefined,
      },
      '../connectionLatency': {
        abortInFlightGatewayLatencyProbe: () => undefined,
      },
      '../../api/superAdminBrokerLogos': {
        abortInFlightSuperAdminLogoFetches: () => 0,
      },
      '../../utils/startupIoPrewarm': {
        abortStartupIoPrewarmFetch: () => false,
      },
      '../../api/economicCalendar': {
        clearEconomicCalendarCache: () => undefined,
      },
      '../../domain/candles/stream/candleMemoryCache': {
        candleMemoryCache: { trimToRecent: () => undefined },
      },
      '../../domain/candles/stream/liveCandleStream': {
        liveCandleStream: { trimIdleStreamsForForegroundSweep: () => 0 },
      },
      '../tradingState': {
        useTradingState: { setState: () => undefined },
      },
      '../positionsState': {
        usePositionsState: {
          getState: () => ({ positions: [] }),
          subscribe: () => () => undefined,
        },
      },
      '../../api/orders/marketOrderInFlight': {
        isMarketOrderBurstActive: () => false,
      },
      '../positionsMutationBarrier': {
        hasProtectedPositionsMutation: () => false,
      },
      '../../utils/devicePerformanceTier': {
        getMemoryBudgetScale: () => 1,
        shouldConserveDeviceMemory: () => false,
        subscribeDeviceMemoryConservation: () => () => undefined,
      },
      '../../query/retryPolicy': {
        shouldRetryQuery: (failureCount: number, _error: unknown, maxRetries = 1) =>
          failureCount < maxRetries,
      },
      '../../utils/memoryPressure': {
        dispatchMemoryPressureTrim: () => undefined,
        getMemoryPressureDiagnostics: () => ({}),
      },
      '../../utils/networkQuality': {
        isLowBandwidthNetwork: () => false,
        subscribeNetworkQuality,
        updateNetworkQualityFromNetInfo,
      },
      '../../ui/components/PendingOrderEventBanner': {
        PendingOrderEventBanner: () => null,
      },
    },
    {
      React: { createElement: () => null },
      requestAnimationFrame:
        overrides?.requestAnimationFrame ??
        ((cb: () => void) => setTimeout(cb, 0) as unknown as number),
      cancelAnimationFrame:
        overrides?.cancelAnimationFrame ??
        ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>)),
    },
  );

  return {
    exported,
    getScheduler: () => capturedScheduler,
    getOnlineSetup: () => capturedOnlineListener,
    mountEffects: () => {
      const cleanups: Array<() => void> = [];
      (exported.AppProviders as (props: { children: null }) => unknown)({ children: null });
      for (const eff of effects) {
        const cleanup = eff();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }
      return () => cleanups.forEach((fn) => fn());
    },
    emitAppState: (nextState: string) => {
      mockAppState.currentState = nextState;
      for (const listener of appStateListeners.get('change') ?? []) {
        listener(nextState);
      }
    },
  };
}

test('iOS NetInfo flaky reachability (isInternetReachable: false) and indeterminate isConnected: null keep History queries online, and reportNetworkSuccess heals genuine link-down', async (t) => {
  __resetNetworkQualityForTests();
  let netInfoCallback: ((state: Record<string, unknown>) => void) | null = null;
  const emitNetInfo = (state: Record<string, unknown>) => {
    netInfoCallback?.(state);
  };
  const sandbox = loadAppProvidersInIosSandbox({
    netInfoAddEventListener: (cb) => {
      netInfoCallback = cb;
      return () => {
        netInfoCallback = null;
      };
    },
    netInfoFetch: async () => ({
      isConnected: true,
      isInternetReachable: false,
      type: 'wifi',
    }),
  });

  const resolveOnline = sandbox.exported.resolveNativeQueryOnlineState as (
    state: Record<string, unknown> | null | undefined,
  ) => boolean;

  assert.equal(resolveOnline({ isConnected: true, isInternetReachable: false }), true);
  assert.equal(resolveOnline({ isConnected: null, isInternetReachable: null }), true);
  assert.equal(resolveOnline({ isConnected: true, isInternetReachable: true }), true);
  assert.equal(resolveOnline({ isConnected: false, isInternetReachable: false }), false);
  assert.equal(resolveOnline(null), true);

  const unmountEffects = sandbox.mountEffects();
  t.after(() => unmountEffects());
  const setupOnline = sandbox.getOnlineSetup();
  assert.ok(setupOnline, 'AppProviders must register an onlineManager event listener on iOS');

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnReconnect: false,
      },
    },
  });
  queryClient.mount();
  const detachOnline = setupOnline!((online) => {
    onlineManager.setOnline(online ?? true);
  });

  t.after(() => {
    detachOnline?.();
    queryClient.unmount();
    queryClient.clear();
    onlineManager.setOnline(true);
    __resetNetworkQualityForTests();
  });

  // 1. Flaky iOS reachability probe (`isConnected: true, isInternetReachable: false`):
  //    History query MUST still fetch instead of pausing forever.
  emitNetInfo({ isConnected: true, isInternetReachable: false, type: 'wifi' });
  assert.equal(onlineManager.isOnline(), true);

  let fetchCalls = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey: ['positionHistory', 'broker-ios:1', 200034],
    queryFn: async () => {
      fetchCalls += 1;
      return [{ ticket: 101, symbol: 'XAUUSD', profit: 42.5 }];
    },
  });
  const unsubObs = observer.subscribe(() => undefined);
  t.after(() => unsubObs());

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCalls, 1, 'History query must execute even when iOS NetInfo reports isInternetReachable: false');
  assert.equal(observer.getCurrentResult().status, 'success');
  assert.equal((observer.getCurrentResult().data as Array<{ ticket: number }>)?.[0]?.ticket, 101);

  // 2. Genuine link-down (`isConnected: false`) pauses new fetches, and any live HTTP
  //    success (`reportNetworkSuccess()`) heals `onlineManager` and resumes the paused query!
  emitNetInfo({ isConnected: false, isInternetReachable: false, type: 'none' });
  assert.equal(onlineManager.isOnline(), false);

  let secondQueryCalls = 0;
  const dealsObserver = new QueryObserver(queryClient, {
    queryKey: ['accountDeals', 'broker-ios:1', 200034, null, null],
    queryFn: async () => {
      secondQueryCalls += 1;
      return { deals: [{ ticket: 505 }], complete: true, reason: null };
    },
  });
  const unsubDeals = dealsObserver.subscribe(() => undefined);
  t.after(() => unsubDeals());

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dealsObserver.getCurrentResult().fetchStatus, 'paused');
  assert.equal(secondQueryCalls, 0);

  // Live HTTP 200 on local bridge calls reportNetworkSuccess() -> heals onlineManager -> resumes query.
  reportNetworkSuccess();
  assert.equal(onlineManager.isOnline(), true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(secondQueryCalls, 1, 'Paused History query must resume immediately when reportNetworkSuccess heals onlineManager');
  assert.equal(dealsObserver.getCurrentResult().status, 'success');
});

test('iOS scroll-pause notifyManager scheduler re-subscribes and drains History callbacks across overlapping scrolls and interrupted multi-batch drains', async () => {
  let scrollPaused = false;
  const pauseListeners = new Set<(paused: boolean) => void>();
  const setScrollPaused = (next: boolean) => {
    scrollPaused = next;
    for (const listener of Array.from(pauseListeners)) {
      listener(next);
    }
  };

  let nextRafId = 1;
  const rafQueue = new Map<number, () => void>();
  const flushOneRaf = () => {
    const first = rafQueue.entries().next();
    if (first.done) return false;
    const [id, cb] = first.value;
    rafQueue.delete(id);
    cb();
    return true;
  };

  const sandbox = loadAppProvidersInIosSandbox({
    isIosScrollPaused: () => scrollPaused,
    subscribeIosScrollPause: (listener) => {
      pauseListeners.add(listener);
      return () => {
        pauseListeners.delete(listener);
      };
    },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafQueue.delete(id);
    },
  });

  const scheduler = sandbox.getScheduler();
  assert.ok(scheduler, 'AppProviders must register notifyManager.setScheduler on iOS');

  // Scenario A: Callback queued during Scroll #1; Scroll #1 ends (entering 24ms settle timer);
  // Scroll #2 begins BEFORE the 24ms settle timer fires -> MUST NOT strand the callback!
  const delivered: number[] = [];
  setScrollPaused(true);
  scheduler!(() => delivered.push(1));
  scheduler!(() => delivered.push(2));
  assert.deepEqual(delivered, []);

  // Scroll #1 ends: starts 24ms settle timer and unsubscribes previous listener.
  setScrollPaused(false);
  // 5ms later (before 24ms timer fires), Scroll #2 begins!
  await new Promise((r) => setTimeout(r, 5));
  setScrollPaused(true);
  // Wait past the 24ms settle timer while Scroll #2 is still active.
  await new Promise((r) => setTimeout(r, 35));
  assert.deepEqual(delivered, [], 'Must not flush while Scroll #2 is active');
  assert.ok(pauseListeners.size >= 1, 'Scheduler must re-subscribe to scroll pause when Scroll #2 interrupts settle timer');

  // Scroll #2 ends -> after 24ms + rAF, ALL callbacks must drain cleanly!
  setScrollPaused(false);
  await new Promise((r) => setTimeout(r, 35));
  while (flushOneRaf()) {
    // drain queued frames
  }
  assert.deepEqual(delivered, [1, 2], 'Queued History query callbacks must flush after overlapping second scroll ends');

  // Scenario B: Multi-batch (>12 callbacks) drain interrupted mid-batch by a new scroll.
  const multiDelivered: number[] = [];
  setScrollPaused(true);
  for (let i = 0; i < 18; i += 1) {
    scheduler!(() => multiDelivered.push(i));
  }
  setScrollPaused(false);
  await new Promise((r) => setTimeout(r, 35));
  // Drain first batch (12 callbacks); remaining 6 wait for next rAF.
  assert.equal(flushOneRaf(), true);
  assert.equal(multiDelivered.length, 12);

  // User starts another scroll BEFORE the second batch rAF executes.
  setScrollPaused(true);
  assert.equal(flushOneRaf(), true);
  assert.equal(multiDelivered.length, 12, 'Second batch must hold while scrolling resumed');
  assert.ok(pauseListeners.size >= 1, 'Scheduler must re-subscribe when scroll interrupts mid-batch drain');

  // Scroll ends -> remaining 6 callbacks must drain completely.
  setScrollPaused(false);
  await new Promise((r) => setTimeout(r, 35));
  while (flushOneRaf()) {
    // drain remaining batch
  }
  assert.equal(multiDelivered.length, 18, 'All remaining multi-batch callbacks must drain once scroll ends');
});

test('iOS inactive -> active recovers active History queries aborted by lifecycle suspension without refetching healthy or 500-errored queries', async (t) => {
  const sandbox = loadAppProvidersInIosSandbox();
  const recover = sandbox.exported.recoverLifecycleAbortedActiveQueries as (
    client: QueryClient,
  ) => Promise<void>;

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 60_000,
      },
    },
  });
  t.after(() => {
    setTimedFetchBackgroundSuspended(false);
    queryClient.clear();
  });

  let historyAttempts = 0;
  let healthyAttempts = 0;
  let serverErrorAttempts = 0;

  // 1. Active History query fails with iOS `inactive` lifecycle AbortError on attempt 1.
  setTimedFetchBackgroundSuspended(true);
  const historyObserver = new QueryObserver(queryClient, {
    queryKey: ['positionHistory', 'broker-ios:1', 200034],
    queryFn: async () => {
      historyAttempts += 1;
      if (historyAttempts === 1) {
        throw createLifecycleAbortError('Request aborted: app is suspended in background.');
      }
      return [{ ticket: 901, symbol: 'EURUSD', profit: 15.25 }];
    },
  });

  // 2. Healthy cached query must NOT be refetched unnecessarily.
  const healthyObserver = new QueryObserver(queryClient, {
    queryKey: ['accountSummary', 'broker-ios:1', '200034'],
    queryFn: async () => {
      healthyAttempts += 1;
      return { balance: 10_000 };
    },
  });

  // 3. Non-abort HTTP 500 error must NOT be auto-retried by lifecycle recovery.
  const serverErrObserver = new QueryObserver(queryClient, {
    queryKey: ['ordersByLogin', 'broker-ios:1', 200034],
    queryFn: async () => {
      serverErrorAttempts += 1;
      const err = new Error('Internal Server Error') as Error & { status: number };
      err.status = 500;
      throw err;
    },
  });

  const u1 = historyObserver.subscribe(() => undefined);
  const u2 = healthyObserver.subscribe(() => undefined);
  const u3 = serverErrObserver.subscribe(() => undefined);
  t.after(() => {
    u1();
    u2();
    u3();
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(historyObserver.getCurrentResult().status, 'error');
  assert.equal(isAbortOrLifecycleSuspensionError(historyObserver.getCurrentResult().error), true);
  assert.equal(healthyObserver.getCurrentResult().status, 'success');
  assert.equal(serverErrObserver.getCurrentResult().status, 'error');

  // iOS returns `inactive -> active`: lift suspension and run lifecycle recovery.
  setTimedFetchBackgroundSuspended(false);
  await recover(queryClient);

  assert.equal(historyAttempts, 2, 'Lifecycle-aborted History query must immediately refetch on active');
  assert.equal(historyObserver.getCurrentResult().status, 'success');
  assert.equal((historyObserver.getCurrentResult().data as Array<{ ticket: number }>)?.[0]?.ticket, 901);
  assert.equal(healthyAttempts, 1, 'Healthy cached query must not be refetched');
  assert.equal(serverErrorAttempts, 1, 'Non-abort 500 query must not be refetched');
});

test('useResolvedTradingLogin subscribes to activeBrokerSession so eagerly-mounted iOS History updates immediately on session switch', () => {
  let currentSessionLogin = '';
  const listeners = new Set<() => void>();
  let subscribedCount = 0;

  const mod = loadTsModule('src/state/tradingLogin.ts', {
    react: {
      useSyncExternalStore: (
        subscribe: (cb: () => void) => () => void,
        getSnapshot: () => string,
      ) => {
        subscribedCount += 1;
        subscribe(() => undefined);
        return getSnapshot();
      },
    },
    './activeBrokerSession': {
      captureActiveBrokerSession: () =>
        currentSessionLogin ? { session: { accountLogin: currentSessionLogin } } : null,
      subscribeActiveBrokerSession: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    './liveAccountState': {
      useLiveAccountState: () => undefined,
    },
    './userPreferences': {
      useUserPreferences: () => undefined,
    },
  });

  const useResolvedTradingLogin = mod.useResolvedTradingLogin as () => number | undefined;
  assert.equal(useResolvedTradingLogin(), undefined);
  assert.equal(subscribedCount, 1);
  assert.equal(listeners.size, 1, 'useResolvedTradingLogin must subscribe to activeBrokerSession');

  currentSessionLogin = '200074';
  assert.equal(useResolvedTradingLogin(), 200074);

  currentSessionLogin = '300099';
  assert.equal(useResolvedTradingLogin(), 300099);
});

test('tradeHistoryPrewarm aligns ranged accountDeals query key with useAccountDealsQuery and ignores flaky isInternetReachable: false', async () => {
  __resetNetworkQualityForTests();
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: false,
    type: 'wifi',
  });
  assert.equal(isOfflineNetwork(), true);
  assert.equal(isLinkDownNetwork(), false);

  const client = new QueryClient();
  const rangeFromMs = 1_794_000_000_000;
  const rangeToMs = 1_794_086_399_999; // 23:59:59.999 of selected day
  const expectedFromSec = Math.floor(rangeFromMs / 1000);
  const expectedToSec = Math.floor(rangeToMs / 1000);
  const expectedHistoryDealsKey = buildAccountDealsQueryKey(
    'broker-ios:1',
    200034,
    expectedFromSec,
    expectedToSec,
  );

  let prewarmFetchCalled = false;
  const mockDealRow = {
    ticket: 77,
    symbol: 'XAUUSD',
    action: 'deal_buy',
    entry: 'entry_out',
    volume: 0.1,
    price: 2650,
    profit: 25,
    swap: 0,
    commission: 0,
    fee: 0,
    time: expectedToSec, // exact final second of selected day
  };
  const prewarm = loadTsModule('src/services/tradeHistoryPrewarm.ts', {
    '@react-native-async-storage/async-storage': {
      __esModule: true,
      default: {
        getItem: async (key: string) =>
          key === 'rtx5-trade-history-v1:broker-ios:200034'
            ? JSON.stringify({
                version: 1,
                brokerId: 'broker-ios',
                accountLogin: '200034',
                savedAt: 1_794_086_399_000,
                closedPositions: [],
                deals: [mockDealRow],
                dealsComplete: true,
                orders: [],
              })
            : null,
        setItem: async () => undefined,
        getAllKeys: async () => [],
        multiRemove: async () => undefined,
      },
    },
    '../api/deals': {
      fetchAccountDealHistory: async () => {
        prewarmFetchCalled = true;
        return { deals: [mockDealRow], complete: true, reason: null, fullFetchedAt: Date.now() };
      },
      dealsApi: { getAccountDeals: async () => [mockDealRow], getDeals: async () => [mockDealRow] },
    },
    '../api/orders/orderHistory': { normalizeOrderHistoryRow: (r: unknown) => r },
    '../api/orders': { ordersApi: { getOrderHistory: async () => [] } },
    '../api/positions': { positionsApi: { getPositionHistory: async () => [] } },
    '../features/history/historyDateRange': {
      resolveEffectiveHistoryDateRange: () => ({ fromMs: rangeFromMs, toMs: rangeToMs }),
    },
    '../query/deals': {
      getChartDealsQueryKey: (ns: string, login?: number) => ['chartDeals', ns, login],
    },
    '../query/dealsHistory': {
      buildAccountDealsQueryKey,
      filterDealsByTimeRange,
    },
    '../query/orders': {
      getOrdersByLoginQueryKey: (ns: string, login?: number) => ['ordersByLogin', ns, login],
    },
    '../query/positions': {
      getPositionHistoryQueryKey: (ns: string, login?: number) => ['positionHistory', ns, login],
    },
    '../state/activeBrokerSession': {
      isActiveBrokerSessionProvenanceCurrent: () => true,
    },
    '../state/providers/AppProviders': { appQueryClient: client },
    '../state/userPreferences': {
      useUserPreferences: {
        getState: () => ({
          historyRange: 'Custom',
          historyFromMs: rangeFromMs,
          historyToMs: rangeToMs,
        }),
      },
    },
    '../utils/startupScheduler': {
      scheduleIdleWork: (cb: () => void) => {
        cb();
        return () => undefined;
      },
    },
    '../utils/networkQuality': {
      isLinkDownNetwork,
      isOfflineNetwork,
      isLowBandwidthNetwork: () => false,
    },
    '../utils/devicePerformanceTier': {
      shouldConserveDeviceMemory: () => false,
    },
  });

  const hydrateAndPrewarm = prewarm.hydrateAndPrewarmTradeHistory as (
    brokerId: string,
    accountLogin: string,
    cacheNamespace: string,
    provenance: Record<string, unknown>,
  ) => void;
  hydrateAndPrewarm('broker-ios', '200034', 'broker-ios:1', {
    brokerId: 'broker-ios',
    accountLogin: '200034',
    credentialGeneration: 1,
  });

  await new Promise((r) => setTimeout(r, 25));

  assert.equal(
    prewarmFetchCalled,
    true,
    'Speculative trade history prewarm must still run when iOS reports flaky isInternetReachable: false (link up)',
  );

  const hydratedDeals = client.getQueryData<{ deals: Array<{ ticket: number }> }>(
    expectedHistoryDealsKey,
  );
  assert.ok(
    hydratedDeals,
    'Hydrated ranged deals must be written to the exact same Math.floor(toMs / 1000) key read by useAccountDealsQuery',
  );
  assert.equal(hydratedDeals.deals.length, 1);
  assert.equal(hydratedDeals.deals[0].ticket, 77);

  client.clear();
  __resetNetworkQualityForTests();
});

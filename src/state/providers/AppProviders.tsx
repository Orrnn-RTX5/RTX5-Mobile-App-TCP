// ============================================================================
// FILE: src/state/providers/AppProviders.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Configures the global React Query client (`appQueryClient`) and wraps the
//   entire application in the core root providers (`AppProviders`):
//     1. Smart Query Retry Logic (`getQueryErrorStatus`, `shouldRetryQuery`):
//        Pure logical helpers that inspect failed HTTP requests. Client errors
//        (`4xx` except `408` Timeout and `429` Rate Limit) fail immediately
//        without retrying, while transient network/server errors retry once.
//     2. Global Query Cache (`appQueryClient`):
//        Creates the shared `QueryClient` with a 5-second `staleTime`,
//        10-minute garbage-collection window (`gcTime`), zero automatic
//        mutation retries (to prevent duplicate trade orders), and disabled
//        window-focus refetch storms.
//     3. Native Lifecycle Binding (`useEffect` in `AppProviders`):
//        - Binds `bindNativeInteractionLifecycle` FIRST so interrupted touch
//          gestures recover as soon as the app returns to the foreground or
//          loses window focus (even for guest users).
//        - Binds `bindNativeQueryFocus` SECOND so React Query pauses polling
//          in the background and resumes in the foreground.
//
// WHAT THIS DOES IN THE UI:
//   - `<GestureHandlerRootView>`: Enables native touch gestures (swipeable rows,
//     bottom sheets, drawers, and `FastPressable` buttons) across the whole screen.
//   - `<SafeAreaProvider initialMetrics={initialWindowMetrics}>`: Supplies
//     device notch, status-bar, and home-indicator insets on the very first
//     frame so headers and bottom tabs never jump at startup.
//   - `<QueryClientProvider>`: Makes cached server state available to every
//     screen and mounts `<PendingOrderEventBanner />` at the top of the screen
//     so triggered/cancelled pending order alerts appear as a tap-to-dismiss
//     floating glass banner over any active screen.
// ============================================================================

// TanStack React Query focus/online controllers, cache client class, notification scheduler, and React context provider.
import { focusManager, notifyManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

// React `PropsWithChildren` type for wrapper components and `useEffect` hook for lifecycle setup.
import { PropsWithChildren, useEffect } from 'react';

// React Native `AppState` (foreground/background detector) and `Platform` (`'ios' | 'android' | 'web'`).
import { AppState, Platform } from 'react-native';

// Network reachability listener so offline devices pause TanStack Query retry storms.
import NetInfo from '@react-native-community/netinfo';

// Root native view required by `react-native-gesture-handler` to capture and coordinate touch gestures in the UI.
import { GestureHandlerRootView } from 'react-native-gesture-handler';

// Safe-area context provider and synchronous boot metrics so UI insets are known before the first frame paints.
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';

// Logic helper that syncs React Native `AppState` with React Query's `focusManager`.
import { bindNativeQueryFocus } from './nativeQueryFocus';

// Lifecycle helper that resets stuck UI touch/press states when the app blurs, backgrounds, or resumes.
import { bindNativeInteractionLifecycle, interactionLifecycle } from '../../utils/interactionLifecycle';
import {
  abortAllInFlightTimedFetches,
  abortInFlightSuspendableTimedFetches,
  isAbortOrLifecycleSuspensionError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
} from '../../utils/apiLatency';
import { resetBinaryOrderFastLaneSocket } from '../../api/binaryTcpOrderClient';
import { abortInFlightGatewayLatencyProbe } from '../connectionLatency';
import { abortInFlightSuperAdminLogoFetches } from '../../api/superAdminBrokerLogos';
import { abortStartupIoPrewarmFetch } from '../../utils/startupIoPrewarm';
import { abortInFlightLoopbackBridgeReadyProbe } from '../../utils/loopbackBridgeReady';
import { clearEconomicCalendarCache } from '../../api/economicCalendar';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import { liveCandleStream } from '../../domain/candles/stream/liveCandleStream';
import { useTradingState } from '../tradingState';
import { usePositionsState } from '../positionsState';
import { isMarketOrderBurstActive } from '../../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../positionsMutationBarrier';
import {
  getMemoryBudgetScale,
  hasObservedMemoryPressure,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { shouldRetryQuery as sharedShouldRetryQuery } from '../../query/retryPolicy';
import { dispatchMemoryPressureTrim, getMemoryPressureDiagnostics, type MemoryPressureReason } from '../../utils/memoryPressure';
import {
  isLowBandwidthNetwork,
  subscribeNetworkQuality,
  updateNetworkQualityFromNetInfo,
  type NetInfoStateLike,
} from '../../utils/networkQuality';

// Floating top UI alert banner that shows triggered/cancelled pending order notifications.
import { PendingOrderEventBanner } from '../../ui/components/PendingOrderEventBanner';

// Smooth frame-by-frame Android IME inset host (replaces legacy 1-frame adjustResize snap).
import { AndroidKeyboardInsetHost } from '../../ui/components/AndroidKeyboardInsetHost';
import { deferUntilAndroidKeyboardGlideSettled } from '../../ui/components/androidKeyboardGlideState';
import { isIosScrollPaused, subscribeIosScrollPause } from '../../utils/iosScrollPauseState';

// On Android and iOS, defer TanStack Query observer notifications across active
// keyboard open/close glides (and active iOS scroll deceleration) so background
// REST polls (positions, orders, account, candles) never trigger mid-scroll or
// mid-glide Fabric ShadowTree commits.
const MAX_PENDING_IOS_SCROLL_QUERY_CALLBACKS = 128;
const IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE = 12;
const ROOT_FLEX_STYLE = { flex: 1 } as const;
let resetPendingIosScrollQueryCallbacks = () => { };

if (Platform.OS === 'android' || Platform.OS === 'ios') {
  const pendingIosScrollQueryCallbacks = new Set<() => void>();
  const pendingImmediateQueryCallbacks = new Set<() => void>();
  let iosScrollQueryUnsubscribe: (() => void) | null = null;
  let flushBatchTimer: ReturnType<typeof setTimeout> | null = null;
  let flushBatchRaf: number | null = null;
  let immediateFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const drainImmediateQueryCallbacks = () => {
    immediateFlushTimer = null;
    if (pendingImmediateQueryCallbacks.size === 0) return;
    const batch = Array.from(pendingImmediateQueryCallbacks);
    pendingImmediateQueryCallbacks.clear();
    for (let i = 0; i < batch.length; i += 1) {
      try {
        batch[i]();
      } catch {
        // Isolate observer callback errors so remaining notifications still flush.
      }
    }
  };

  const scheduleImmediateQueryCallback = (callback: () => void) => {
    pendingImmediateQueryCallbacks.add(callback);
    if (immediateFlushTimer === null) {
      immediateFlushTimer = setTimeout(drainImmediateQueryCallbacks, 0);
    }
  };

  const ensureIosScrollQueryFlushSubscription = () => {
    if (iosScrollQueryUnsubscribe || pendingIosScrollQueryCallbacks.size === 0) {
      return;
    }
    iosScrollQueryUnsubscribe = subscribeIosScrollPause((paused) => {
      if (!paused) {
        iosScrollQueryUnsubscribe?.();
        iosScrollQueryUnsubscribe = null;
        flushIosScrollQueryCallbacks();
      }
    });
  };

  const clearFlushBatchTimer = () => {
    if (flushBatchTimer !== null) {
      clearTimeout(flushBatchTimer);
      flushBatchTimer = null;
    }
    if (flushBatchRaf !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(flushBatchRaf);
      }
      flushBatchRaf = null;
    }
  };

  const scheduleNextQueryBatchFrame = () => {
    if (flushBatchRaf !== null || flushBatchTimer !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      flushBatchRaf = requestAnimationFrame(() => {
        flushBatchRaf = null;
        drainNextIosScrollQueryBatch();
      });
    } else {
      flushBatchTimer = setTimeout(drainNextIosScrollQueryBatch, 16);
    }
  };

  const drainNextIosScrollQueryBatch = () => {
    flushBatchTimer = null;
    flushBatchRaf = null;
    if (pendingIosScrollQueryCallbacks.size === 0) {
      return;
    }
    if (isIosScrollPaused()) {
      // Re-subscribe if another iOS scroll began during the post-scroll settle delay
      // or between frame-paced batches so queued History/query callbacks are never stranded.
      ensureIosScrollQueryFlushSubscription();
      return;
    }
    const batch: Array<() => void> = [];
    for (const cb of pendingIosScrollQueryCallbacks) {
      pendingIosScrollQueryCallbacks.delete(cb);
      batch.push(cb);
      if (batch.length >= IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE) {
        break;
      }
    }
    batch.forEach((cb) => {
      try {
        cb();
      } catch {
        // Isolate observer callback errors so remaining notifications still flush.
      }
    });
    if (pendingIosScrollQueryCallbacks.size > 0) {
      if (isIosScrollPaused()) {
        ensureIosScrollQueryFlushSubscription();
      } else {
        // Yield a real display frame between query chunks so post-scroll settle
        // never causes a multi-chunk thundering-herd hitch on iPhone.
        scheduleNextQueryBatchFrame();
      }
    }
  };

  const flushIosScrollQueryCallbacks = () => {
    if (pendingIosScrollQueryCallbacks.size === 0) {
      return;
    }
    if (isIosScrollPaused()) {
      ensureIosScrollQueryFlushSubscription();
      return;
    }
    // Stagger query observer flushing 1 frame behind live-quote row commits
    // so scroll-end settle stays smooth across 60/120Hz frames.
    if (flushBatchTimer === null && flushBatchRaf === null) {
      flushBatchTimer = setTimeout(() => {
        flushBatchTimer = null;
        if (pendingIosScrollQueryCallbacks.size === 0) {
          return;
        }
        if (isIosScrollPaused()) {
          ensureIosScrollQueryFlushSubscription();
          return;
        }
        scheduleNextQueryBatchFrame();
      }, 24);
    }
  };

  resetPendingIosScrollQueryCallbacks = () => {
    clearFlushBatchTimer();
    pendingIosScrollQueryCallbacks.clear();
    if (immediateFlushTimer !== null) {
      clearTimeout(immediateFlushTimer);
      immediateFlushTimer = null;
    }
    pendingImmediateQueryCallbacks.clear();
    if (iosScrollQueryUnsubscribe) {
      iosScrollQueryUnsubscribe();
      iosScrollQueryUnsubscribe = null;
    }
  };

  notifyManager.setScheduler((callback) => {
    if (deferUntilAndroidKeyboardGlideSettled(callback)) {
      return;
    }
    if (isIosScrollPaused()) {
      // Keep the deferred callback set strictly bounded by draining an oldest chunk if saturated.
      if (
        !pendingIosScrollQueryCallbacks.has(callback) &&
        pendingIosScrollQueryCallbacks.size >= MAX_PENDING_IOS_SCROLL_QUERY_CALLBACKS
      ) {
        const overflow: Array<() => void> = [];
        for (const oldest of pendingIosScrollQueryCallbacks) {
          pendingIosScrollQueryCallbacks.delete(oldest);
          overflow.push(oldest);
          if (overflow.length >= IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE) {
            break;
          }
        }
        setTimeout(() => {
          overflow.forEach((cb) => {
            try {
              cb();
            } catch {
              // Isolate observer callback errors.
            }
          });
        }, 0);
      }
      pendingIosScrollQueryCallbacks.add(callback);
      ensureIosScrollQueryFlushSubscription();
      return;
    }
    scheduleImmediateQueryCallback(callback);
  });
}

// Pure logic helper: extracts a numeric HTTP status code from an unknown error object, or `undefined` if none exists.
function getQueryErrorStatus(error: unknown): number | undefined {
  // Ignore null, undefined, or primitive error values.
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  // Treat the error object as a key-value map to inspect common status properties.
  const record = error as Record<string, unknown>;

  // Direct `.status` number (used by `ApiError` and standard HTTP errors).
  if (typeof record.status === 'number') {
    return record.status;
  }

  // Alternative `.statusCode` number used by some backend/transport errors.
  if (typeof record.statusCode === 'number') {
    return record.statusCode;
  }

  // Nested `.response.status` number (used by wrapped HTTP client responses).
  const response = record.response;
  if (response && typeof response === 'object') {
    const responseStatus = (response as Record<string, unknown>).status;
    return typeof responseStatus === 'number' ? responseStatus : undefined;
  }

  // No recognizable numeric HTTP status code found.
  return undefined;
}

// Pure logic helper: decides whether a failed React Query request should be retried.
// Note: `TimeoutError` from `timedFetch` has `isAbortOrLifecycleSuspensionError(err) === false`,
// so slow-network timeouts receive 1 bounded retry while genuine user/lifecycle aborts do not.
function shouldRetryQuery(failureCount: number, error: unknown) {
  if (
    isAbortOrLifecycleSuspensionError(error) ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
    return false;
  }

  return sharedShouldRetryQuery(failureCount, error, 1);
}

const isBulkyHistoricalQueryHead = (head: unknown): boolean =>
  head === 'candles' ||
  head === 'deals' ||
  head === 'accountDeals' ||
  head === 'positionHistory' ||
  head === 'ordersByLogin' ||
  head === 'accountOrders' ||
  head === 'transactions';

const isHeavyMemoryQueryHead = (head: unknown): boolean =>
  isBulkyHistoricalQueryHead(head) ||
  head === 'equityHistory' ||
  head === 'history' ||
  head === 'orders' ||
  head === 'market' ||
  head === 'market-status' ||
  head === 'instrument' ||
  head === 'instruments' ||
  head === 'alerts' ||
  head === 'positions' ||
  head === 'pendingOrders' ||
  head === 'accountSummary' ||
  head === 'accountDetail' ||
  head === 'accounts' ||
  head === 'broker' ||
  head === 'brokerConfig' ||
  head === 'brokerServers' ||
  head === 'publicBrokerSignUpConfig' ||
  head === 'calc' ||
  head === 'calculators' ||
  head === 'watchlist' ||
  head === 'health' ||
  head === 'orrnnDemoStatus' ||
  head === 'orrnnDemoGroups';

let observedMemoryWarningForGc = false;

/**
 * Computes the active React Query `gcTime` dynamically from the device's
 * memory budget scale (halved once after an OS `memoryWarning`, avoiding
 * double-halving once `getMemoryBudgetScale()` already reflects the warning).
 */
export function computeDynamicQueryGcTime(
  afterMemoryWarning = observedMemoryWarningForGc,
): number {
  const baseMs = Platform.OS === 'ios' ? 120_000 : 60_000;
  // `getMemoryBudgetScale()` already applies a 0.5x step-down once
  // `hasObservedMemoryPressure()` is latched, so only apply `warningMultiplier`
  // when the warning has not yet been incorporated by the device tier scale.
  const warningMultiplier = afterMemoryWarning && !hasObservedMemoryPressure() ? 0.5 : 1;
  return Math.max(20_000, Math.round(baseMs * getMemoryBudgetScale() * warningMultiplier));
}

// Tracks whether the logged-in root layout owns the primary AppState suspend/abort
// listener so AppProviders skips redundant duplicate abort calls per transition.
let rootLayoutLifecycleOwnerActive = false;

export function setRootLayoutLifecycleOwnerActive(active: boolean): void {
  rootLayoutLifecycleOwnerActive = active;
}

// Global singleton React Query client shared across all screens and session-reset utilities.
export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Keep fetched data fresh for 5 seconds so quick tab/screen switches reuse cached data.
      staleTime: 5_000,

      // Retain unused query cache entries in memory for 3 minutes on iOS (60s on Android below)
      // before garbage collection so large historical/candle payloads do not linger on mobile devices.
      gcTime: 3 * 60_000,

      // Use the status-aware retry rule defined above.
      retry: shouldRetryQuery,

      // Back off retries more gently on low-bandwidth 2G/3G links so congested sockets can recover.
      retryDelay: (attempt) =>
        Math.min((isLowBandwidthNetwork() ? 2_500 : 1_000) * 2 ** attempt, 15_000),

      // Disable automatic refetch on window focus, background intervals, and NetInfo reconnect flaps so
      // foregroundSessionRecovery stays the single coordinated resume path (prevents
      // thundering-herd query refetches and background socket leaks on iOS/Android).
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchIntervalInBackground: false,
    },
    mutations: {
      // Never auto-retry mutations (such as placing or closing orders) to prevent duplicate executions.
      // Keep `networkMode: 'always'` so flaky NetInfo `isInternetReachable` probes never silently
      // freeze trade execution buttons when the transport is actually reachable.
      retry: 0,
      networkMode: 'always',
    },
  },
});

function syncDynamicQueryGcTime(afterMemoryWarning = observedMemoryWarningForGc): void {
  const defaults = appQueryClient.getDefaultOptions();
  appQueryClient.setDefaultOptions({
    ...defaults,
    queries: {
      ...defaults.queries,
      gcTime: computeDynamicQueryGcTime(afterMemoryWarning),
    },
  });
}

if (Platform.OS !== 'web') {
  syncDynamicQueryGcTime();
}

// Only treat genuine OS link-down (`isConnected === false`) as offline for React Query's
// `onlineManager`. On iOS (VPN, iCloud Private Relay, IPv6/NAT64 cellular, captive Wi-Fi,
// initial reachability probes, or local `127.0.0.1:18404` bridge traffic), NetInfo often
// reports `isConnected: null` or `isInternetReachable: false` even while the trading bridge
// is healthy; pausing `onlineManager` on those probes freezes History queries indefinitely.
export function resolveNativeQueryOnlineState(
  state: NetInfoStateLike | null | undefined,
): boolean {
  return state?.isConnected !== false;
}

// Re-triggers active queries whose last load was aborted by an iOS `inactive` / background
// lifecycle suspension (or left stranded pending/idle without data after cancelQueries),
// without refetching healthy cached queries or real server errors.
export function recoverLifecycleAbortedActiveQueries(
  queryClient: QueryClient = appQueryClient,
): Promise<void> {
  return queryClient.refetchQueries(
    {
      type: 'active',
      predicate: (query) =>
        (query.state.status === 'error' && isAbortOrLifecycleSuspensionError(query.state.error)) ||
        (query.state.data === undefined &&
          query.state.status === 'pending' &&
          query.state.fetchStatus === 'idle' &&
          query.isActive()),
    },
    { cancelRefetch: false },
  );
}

// Root provider component that wraps the entire app tree with gesture, safe-area, query cache, and notification banner support.
export function AppProviders({ children }: PropsWithChildren) {
  // Bind native OS lifecycle listeners once when the root provider mounts.
  useEffect(() => {
    // Restore UI touch ownership first (on AppState change or Android blur/focus) before query polling resumes.
    // This UI recovery also runs for logged-out guests and never waits for auth token validation.
    const unbindInteractions = bindNativeInteractionLifecycle(Platform.OS, AppState);

    // Connect native foreground/background transitions to React Query's `focusManager`.
    const unbindQueryFocus = bindNativeQueryFocus(Platform.OS, AppState, focusManager);

    // Connect native link state to React Query's `onlineManager` so genuine offline
    // devices pause background retry storms while flaky iOS reachability probes never
    // freeze History queries (and live HTTP successes immediately heal online status).
    let unbindOnlineManager = () => { };
    if (Platform.OS !== 'web') {
      let disposedOnline = false;
      onlineManager.setEventListener((setOnline) => {
        const syncOnlineFromNetInfo = (state: NetInfoStateLike | null | undefined) => {
          updateNetworkQualityFromNetInfo(state);
          if (!disposedOnline) {
            setOnline(resolveNativeQueryOnlineState(state));
          }
        };
        const unsubscribeNetInfo = NetInfo.addEventListener(syncOnlineFromNetInfo);
        const unsubscribeNetworkQuality = subscribeNetworkQuality((snapshot) => {
          if (!disposedOnline && snapshot.isConnected) {
            setOnline(true);
          }
        });
        void NetInfo.fetch()
          .then(syncOnlineFromNetInfo)
          .catch(() => {
            // Keep default online state if initial NetInfo probe fails.
          });
        return () => {
          disposedOnline = true;
          unsubscribeNetInfo();
          unsubscribeNetworkQuality();
        };
      });
      unbindOnlineManager = () => {
        disposedOnline = true;
        onlineManager.setEventListener(() => undefined);
      };
    }

    const trimInactiveQueryCaches = (reason: MemoryPressureReason) => {
      try {
        if (reason === 'memoryWarning' || reason === 'manual') {
          appQueryClient.removeQueries({
            type: 'inactive',
            predicate: (query) => isHeavyMemoryQueryHead(query.queryKey[0]),
          });
        } else {
          // On routine `'background'` transitions, preserve core hydrated trading/catalog caches
          // (`instrument`, `instruments`, `market`, `broker`, `accountSummary`, `positions`,
          // `pendingOrders`, `accounts`) unless the device is in memory-conservation mode so
          // returning to foreground on slow 2G/3G networks avoids a cold-refetch waterfall.
          const conserveMemory = shouldConserveDeviceMemory();
          const isAndroid = Platform.OS === 'android';
          const staleCutoffMs = Date.now() - 60_000;
          appQueryClient.removeQueries({
            type: 'inactive',
            predicate: (query) => {
              const head = query.queryKey[0];
              if (conserveMemory) {
                return isHeavyMemoryQueryHead(head);
              }
              if (isAndroid && isBulkyHistoricalQueryHead(head)) {
                return true;
              }
              return (
                isBulkyHistoricalQueryHead(head) &&
                (query.state.dataUpdatedAt === 0 || query.state.dataUpdatedAt < staleCutoffMs)
              );
            },
          });
        }
      } catch {
        // Best-effort memory trimming must never throw.
      }
      if (reason === 'memoryWarning' || reason === 'manual') {
        clearEconomicCalendarCache();
      }
      if (reason === 'memoryWarning') {
        // Stagger the cross-subsystem trim bus one tick behind the cheap query
        // sweep above so a low-memory episode does not stack the query-cache
        // scan and every registered trim listener into a single blocking JS
        // turn. Repeated warnings are coalesced inside the bus itself.
        setTimeout(() => {
          dispatchMemoryPressureTrim(reason);
        }, 0);
      } else {
        dispatchMemoryPressureTrim(reason);
      }
    };

    // Keep React Query's default `gcTime` synced whenever device RAM classification
    // resolves or conservation mode engages.
    const unsubscribeMemoryConservation = Platform.OS !== 'web'
      ? subscribeDeviceMemoryConservation(() => {
        syncDynamicQueryGcTime();
      })
      : null;

    // On Android, defer background cache trims + Fabric unmounts by 1200ms so
    // MainActivity.onPause / onStop / saveInstanceState finish cleanly before
    // JS heap churn runs (prevents low-RAM Background ANRs, Sentry #7907569039).
    const ANDROID_BACKGROUND_TRIM_DEFER_MS = 1200;
    const androidBackgroundTrimTimerRef: { current: ReturnType<typeof setTimeout> | null } = {
      current: null,
    };
    // Timestamp of the last memoryWarning handler sweep, so a burst of OS
    // warnings inside one pressure episode runs the heavy sweep only once.
    let lastMemoryWarningTrimAtMs = 0;
    const clearAndroidBackgroundTrimTimer = () => {
      if (androidBackgroundTrimTimerRef.current !== null) {
        clearTimeout(androidBackgroundTrimTimerRef.current);
        androidBackgroundTrimTimerRef.current = null;
      }
    };
    // On iOS, defer lifecycle-aborted query recovery on foreground resume by
    // 350ms so the refetch burst never detonates at T+0ms in the same turn as
    // resume layout (Sentry #7903032228). Cancelled if backgrounded again.
    let iosResumeRecoverTimer: ReturnType<typeof setTimeout> | null = null;
    const clearIosResumeRecoverTimer = () => {
      if (iosResumeRecoverTimer !== null) {
        clearTimeout(iosResumeRecoverTimer);
        iosResumeRecoverTimer = null;
      }
    };
    const scheduleIosResumeRecovery = () => {
      clearIosResumeRecoverTimer();
      iosResumeRecoverTimer = setTimeout(() => {
        iosResumeRecoverTimer = null;
        if (AppState.currentState === 'active') {
          void recoverLifecycleAbortedActiveQueries(appQueryClient).catch(() => undefined);
        }
      }, 350);
    };
    const scheduleBackgroundTrim = () => {
      if (Platform.OS !== 'android') {
        trimInactiveQueryCaches('background');
        return;
      }
      clearAndroidBackgroundTrimTimer();
      androidBackgroundTrimTimerRef.current = setTimeout(() => {
        androidBackgroundTrimTimerRef.current = null;
        if (AppState.currentState === 'background') {
          trimInactiveQueryCaches('background');
        }
      }, ANDROID_BACKGROUND_TRIM_DEFER_MS);
    };

    // On both iOS and Android, proactively shed inactive caches + hidden retained trees when the OS
    // raises a memory warning so Jetsam / Android LMK are far less likely to terminate the app.
    const memoryWarningSubscription = Platform.OS !== 'web'
      ? AppState.addEventListener('memoryWarning', () => {
        clearAndroidBackgroundTrimTimer();
        observedMemoryWarningForGc = true;
        syncDynamicQueryGcTime(true);
        const nowMs = Date.now();
        if (nowMs - lastMemoryWarningTrimAtMs < 1000) {
          return;
        }
        lastMemoryWarningTrimAtMs = nowMs;
        trimInactiveQueryCaches('memoryWarning');
      })
      : null;

    // Sync initial background network gate immediately on mount. A cold launch
    // can begin in iOS 'inactive' (transient overlays) or in 'background', and
    // both must gate new reads until the app is truly active again.
    let iosColdInactiveReconcileTimer: ReturnType<typeof setTimeout> | null = null;
    const clearIosColdInactiveReconcileTimer = () => {
      if (iosColdInactiveReconcileTimer !== null) {
        clearTimeout(iosColdInactiveReconcileTimer);
        iosColdInactiveReconcileTimer = null;
      }
    };
    let iosStartedSuspended = false;
    if (Platform.OS !== 'web') {
      const initialState = AppState.currentState;
      const initiallySuspended = initialState === 'background' || (Platform.OS === 'ios' && initialState === 'inactive');
      iosStartedSuspended = initiallySuspended;
      setTimedFetchBackgroundSuspended(initiallySuspended);
      // Mirror the bind-time AppState sync explicitly so the shared interaction
      // lifecycle never stays at its foreground default after a cold launch in
      // the background. iOS inactive keeps foreground true (transient overlays
      // must not tear down foreground taps) while suspending active gestures;
      // the timed-fetch gate above covers background reads for that state.
      if (Platform.OS === 'ios' && initialState === 'inactive') {
        (interactionLifecycle as { setActive?: (active: boolean, suspendGestures?: boolean) => void } | undefined)?.setActive?.(false, true);
      } else if (initialState === 'active' || initialState === 'background') {
        (interactionLifecycle as { setActive?: (active: boolean, suspendGestures?: boolean) => void } | undefined)?.setActive?.(initialState === 'active');
      }
    }

    // On both iOS and Android, immediately gate new background reads, cancel in-flight
    // HTTP/Query/probe tasks (preventing iOS reclaimed-socket SIGPIPE crashes on resume,
    // `RTX5-MOBILE-6` / `RTX5-MOBILE-3`), and trim non-essential caches when entering
    // true background so dirty RAM drops immediately instead of triggering OS background kills.
    const backgroundTrimSubscription = Platform.OS !== 'web'
      ? AppState.addEventListener('change', (state) => {
        clearIosColdInactiveReconcileTimer();
        if (Platform.OS === 'ios' && state === 'inactive') {
          clearIosResumeRecoverTimer();
          // When logged in, `app/_layout.tsx` owns the authoritative `inactive` abort pass
          // so these 5 calls execute once per transition instead of twice.
          if (rootLayoutLifecycleOwnerActive) {
            return;
          }
          // Gate brand-new background reads/calcs AND abort in-flight non-mutating reads
          // (GET/HEAD/calculate) as soon as the user begins swiping home (`inactive -> background`,
          // `RTX5-MOBILE-3` / `RTX5-MOBILE-6` / `RTX5-MOBILE-C`), without suspending live
          // WebSockets, active trade/auth mutations, or caches during brief overlays.
          setTimedFetchBackgroundSuspended(true);
          abortInFlightGatewayLatencyProbe();
          abortStartupIoPrewarmFetch();
          abortInFlightSuspendableTimedFetches();
          abortInFlightLoopbackBridgeReadyProbe();
          return;
        }
        if (state === 'background') {
          clearIosResumeRecoverTimer();
          if (rootLayoutLifecycleOwnerActive) {
            // Logged-in root lifecycle already runs the core network/query aborts once;
            // run only the complementary AppProviders cleanup and cache trim here.
            abortInFlightSuperAdminLogoFetches();
            abortStartupIoPrewarmFetch();
            scheduleBackgroundTrim();
          } else {
            setTimedFetchBackgroundSuspended(true);
            abortInFlightGatewayLatencyProbe();
            abortInFlightSuperAdminLogoFetches();
            abortStartupIoPrewarmFetch();
            abortInFlightLoopbackBridgeReadyProbe();
            abortAllInFlightTimedFetches();
            resetBinaryOrderFastLaneSocket();
            void appQueryClient.cancelQueries().catch(() => undefined);
            scheduleBackgroundTrim();
          }
        } else if (state === 'active') {
          clearAndroidBackgroundTrimTimer();
          setTimedFetchBackgroundSuspended(false);
          if (Platform.OS === 'ios') {
            // Defer the recovery refetch burst 350ms past resume layout instead
            // of firing it synchronously at T+0ms on every iOS resume.
            scheduleIosResumeRecovery();
          } else if (Platform.OS === 'android') {
            // Android shares the same 350ms deferral (timer auto-cancels via
            // clearIosResumeRecoverTimer on inactive/background) so the query
            // recovery burst never collides with the T+0 foreground resume burst.
            scheduleIosResumeRecovery();
          } else {
            void recoverLifecycleAbortedActiveQueries(appQueryClient).catch(() => undefined);
          }
        }
      })
      : null;

    // On iOS, if cold launch mounted while `AppState.currentState === 'inactive'` and
    // UIKit finished transitioning to `'active'` before the change listener attached,
    // reconcile the suspended fetch gate and recover any aborted cold-start queries.
    if (Platform.OS === 'ios' && iosStartedSuspended) {
      iosColdInactiveReconcileTimer = setTimeout(() => {
        iosColdInactiveReconcileTimer = null;
        if (AppState.currentState === 'active' && isTimedFetchBackgroundSuspended()) {
          setTimedFetchBackgroundSuspended(false);
          (interactionLifecycle as { setActive?: (active: boolean, suspendGestures?: boolean) => void } | undefined)?.setActive?.(true);
          scheduleIosResumeRecovery();
        }
      }, 250);
    }

    // Periodic foreground idle sweep: every 60s while active, prune inactive stale heavy queries
    // (>60s old, zero active observers) and trim excess symbol candle caches so long 1-2h sessions
    // stay flat in RAM with zero visible impact or latency penalty. Armed ONLY while foregrounded
    // so zero repeating timers stay registered in TimingModule while the app is backgrounded.
    let foregroundIdleSweepInterval: ReturnType<typeof setInterval> | null = null;
    const stopForegroundIdleSweep = () => {
      if (foregroundIdleSweepInterval !== null) {
        clearInterval(foregroundIdleSweepInterval);
        foregroundIdleSweepInterval = null;
      }
    };
    const startForegroundIdleSweep = () => {
      if (Platform.OS === 'web' || foregroundIdleSweepInterval !== null) return;
      foregroundIdleSweepInterval = setInterval(() => {
        if (AppState.currentState !== 'active') {
          stopForegroundIdleSweep();
          return;
        }
        const now = Date.now();
        const staleCutoffMs = now - 60_000;
        const androidBulkyCutoffMs = now - 45_000;
        const isAndroid = Platform.OS === 'android';
        try {
          appQueryClient.removeQueries({
            type: 'inactive',
            predicate: (query) => {
              const head = query.queryKey[0];
              const isUnstampedHydrated = query.state.dataUpdatedAt <= 0;
              if (
                isAndroid &&
                isBulkyHistoricalQueryHead(head) &&
                (isUnstampedHydrated || query.state.dataUpdatedAt < androidBulkyCutoffMs)
              ) {
                return true;
              }
              return (
                isHeavyMemoryQueryHead(head) &&
                (isUnstampedHydrated || query.state.dataUpdatedAt < staleCutoffMs)
              );
            },
          });
          const budgetScale = getMemoryBudgetScale();
          if (isAndroid) {
            candleMemoryCache.trimToRecent(Math.max(2, Math.round(4 * budgetScale)));
          } else if (budgetScale >= 1) {
            candleMemoryCache.trimToRecent(6);
          } else {
            candleMemoryCache.trimToRecent(Math.max(2, Math.round(6 * budgetScale)));
          }
          liveCandleStream.trimIdleStreamsForForegroundSweep?.();
          useTradingState.setState((tradingState) => {
            const candleEntries = Object.entries(tradingState.candles);
            if (candleEntries.length <= 2) {
              return tradingState;
            }
            return { candles: Object.fromEntries(candleEntries.slice(-2)) };
          });
        } catch {
          // Best-effort foreground housekeeping must never throw.
        }
      }, 60_000);
    };

    if (Platform.OS !== 'web' && AppState.currentState === 'active') {
      startForegroundIdleSweep();
    }

    const idleSweepStateSubscription = Platform.OS !== 'web'
      ? AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          startForegroundIdleSweep();
        } else {
          stopForegroundIdleSweep();
        }
      })
      : null;

    // Debounced post-trade-close and post-open-burst memory reclamation watcher:
    // - After positions are closed, reclaim bulky historical caches and excess candle RAM once settled.
    // - While opening many trades in a session (e.g. 10, 20, ..., 100 trades), periodically reclaim
    //   inactive bulky query caches, excess offscreen caches, and nudge Hermes GC once each burst
    //   settles so RAM stays flat instead of ratcheting upward across 100 opens.
    let prevOpenCount = usePositionsState.getState().positions.length;
    let peakOpenCountSinceTrim = prevOpenCount;
    let openedCountSinceBurstTrim = 0;
    let postCloseTrimTimer: ReturnType<typeof setTimeout> | null = null;
    let postOpenBurstTrimTimer: ReturnType<typeof setTimeout> | null = null;
    let postCloseTrimRetried = false;
    let postOpenBurstTrimRetried = false;
    let postClosePositionsUnsubscribe: (() => void) | null = null;

    const clearPostCloseTrimTimer = () => {
      if (postCloseTrimTimer !== null) {
        clearTimeout(postCloseTrimTimer);
        postCloseTrimTimer = null;
      }
    };

    const clearPostOpenBurstTrimTimer = () => {
      if (postOpenBurstTrimTimer !== null) {
        clearTimeout(postOpenBurstTrimTimer);
        postOpenBurstTrimTimer = null;
      }
    };

    const reclaimTradeSessionCaches = () => {
      try {
        appQueryClient.removeQueries({ type: 'inactive', predicate: (query) => isBulkyHistoricalQueryHead(query.queryKey[0]) });
      } catch {
        // Best-effort memory trimming must never throw.
      }
      try {
        candleMemoryCache.trimToRecent(Platform.OS === 'android' ? 3 : 4);
      } catch {
        // Best-effort memory trimming must never throw.
      }
      try {
        useTradingState.setState((tradingState) => {
          const candleEntries = Object.entries(tradingState.candles);
          if (candleEntries.length <= 2) {
            return tradingState;
          }
          return { candles: Object.fromEntries(candleEntries.slice(-2)) };
        });
      } catch {
        // Best-effort memory trimming must never throw.
      }
    };

    const triggerOptionalTradeRuntimeGc = () => {
      try {
        if (typeof (globalThis as any).gc === 'function') {
          (globalThis as any).gc?.();
        } else {
          (globalThis as any).HermesInternal?.gc?.();
        }
      } catch {
        // Best-effort GC trigger must never throw.
      }
    };

    const runPostCloseTrim = () => {
      postCloseTrimTimer = null;
      if (AppState.currentState !== 'active') {
        return;
      }
      if (isMarketOrderBurstActive() || hasProtectedPositionsMutation()) {
        if (!postCloseTrimRetried) {
          postCloseTrimRetried = true;
          postCloseTrimTimer = setTimeout(runPostCloseTrim, 1200);
        }
        return;
      }
      postCloseTrimRetried = false;
      clearPostOpenBurstTrimTimer();
      openedCountSinceBurstTrim = 0;
      reclaimTradeSessionCaches();
      dispatchMemoryPressureTrim('tradeClose');
      triggerOptionalTradeRuntimeGc();
      peakOpenCountSinceTrim = usePositionsState.getState().positions.length;
    };

    const runPostOpenBurstTrim = () => {
      postOpenBurstTrimTimer = null;
      if (AppState.currentState !== 'active') {
        return;
      }
      if (isMarketOrderBurstActive() || hasProtectedPositionsMutation()) {
        if (!postOpenBurstTrimRetried) {
          postOpenBurstTrimRetried = true;
          postOpenBurstTrimTimer = setTimeout(runPostOpenBurstTrim, 1500);
        }
        return;
      }
      postOpenBurstTrimRetried = false;
      openedCountSinceBurstTrim = 0;
      reclaimTradeSessionCaches();
      dispatchMemoryPressureTrim('tradeBurst');
      triggerOptionalTradeRuntimeGc();
    };

    const schedulePostCloseTrim = () => {
      clearPostCloseTrimTimer();
      postCloseTrimRetried = false;
      postCloseTrimTimer = setTimeout(runPostCloseTrim, 1800);
    };

    const schedulePostOpenBurstTrim = () => {
      clearPostOpenBurstTrimTimer();
      postOpenBurstTrimRetried = false;
      postOpenBurstTrimTimer = setTimeout(runPostOpenBurstTrim, 2200);
    };

    const startPostCloseWatcher = () => {
      if (Platform.OS === 'web' || postClosePositionsUnsubscribe !== null) return;
      prevOpenCount = usePositionsState.getState().positions.length;
      peakOpenCountSinceTrim = Math.max(peakOpenCountSinceTrim, prevOpenCount);
      postClosePositionsUnsubscribe = usePositionsState.subscribe((state) => {
        const nextCount = state.positions.length;
        if (nextCount > prevOpenCount) {
          peakOpenCountSinceTrim = Math.max(peakOpenCountSinceTrim, nextCount);
          openedCountSinceBurstTrim += nextCount - prevOpenCount;
          if (openedCountSinceBurstTrim >= 10) {
            schedulePostOpenBurstTrim();
          }
        }
        if (
          nextCount < prevOpenCount &&
          ((nextCount === 0 && peakOpenCountSinceTrim >= 1) || peakOpenCountSinceTrim - nextCount >= 5)
        ) {
          schedulePostCloseTrim();
        }
        prevOpenCount = nextCount;
      });
    };

    const stopPostCloseWatcher = () => {
      clearPostCloseTrimTimer();
      clearPostOpenBurstTrimTimer();
      postCloseTrimRetried = false;
      postOpenBurstTrimRetried = false;
      openedCountSinceBurstTrim = 0;
      if (postClosePositionsUnsubscribe !== null) {
        postClosePositionsUnsubscribe();
        postClosePositionsUnsubscribe = null;
      }
    };

    let postCloseStateSubscription: { remove: () => void } | null = null;
    if (Platform.OS !== 'web') {
      startPostCloseWatcher();
      postCloseStateSubscription = AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          stopPostCloseWatcher();
        } else if (state === 'active') {
          startPostCloseWatcher();
        }
      });
    }

    // Clean up native listeners and any queued scroll query callbacks when unmounting.
    return () => {
      unbindInteractions();
      unbindQueryFocus();
      unbindOnlineManager();
      memoryWarningSubscription?.remove();
      unsubscribeMemoryConservation?.();
      clearAndroidBackgroundTrimTimer();
      clearIosResumeRecoverTimer();
      clearIosColdInactiveReconcileTimer();
      backgroundTrimSubscription?.remove();
      idleSweepStateSubscription?.remove();
      stopForegroundIdleSweep();
      stopPostCloseWatcher();
      postCloseStateSubscription?.remove();
      resetPendingIosScrollQueryCallbacks();
    };
  }, []);

  return (
    // Full-screen UI container that enables native gesture recognition across all child screens and sheets.
    <GestureHandlerRootView style={ROOT_FLEX_STYLE}>
      {/* Provides notch/status-bar/home-indicator safe-area insets immediately from frame 0 to prevent UI layout jumps. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        {/* Smoothly syncs Android root bottom padding with IME open/close animations on the UI thread. */}
        <AndroidKeyboardInsetHost>
          {/* Supplies `appQueryClient` to all screens and renders the floating `<PendingOrderEventBanner />` overlay at the top of the UI. */}
          <QueryClientProvider client={appQueryClient}>{children}<PendingOrderEventBanner /></QueryClientProvider>
        </AndroidKeyboardInsetHost>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Runs app-level memory optimization passes on demand (for example when triggered
 * manually from the Memory & Performance screen or under memory pressure).
 * Removes inactive React Query entries, clears optional caches, dispatches the
 * cross-subsystem memory-pressure trim bus, and triggers GC if exposed by the runtime.
 */
export function runAppMemoryOptimization(
  reason: MemoryPressureReason = 'manual',
): { removedQueries: number; gcInvoked: boolean } {
  let removedQueries = 0;
  try {
    const queryCache = appQueryClient.getQueryCache();
    const allQueries = queryCache.getAll();
    const aggressive = reason === 'manual' || reason === 'memoryWarning';
    const conserveMemory = shouldConserveDeviceMemory();
    const staleCutoffMs = Date.now() - 60_000;
    for (const query of allQueries) {
      if (query.getObserversCount() !== 0) {
        continue;
      }
      const head = query.queryKey[0];
      const shouldRemove =
        aggressive ||
        ((reason === 'tradeClose' || reason === 'tradeBurst') && isBulkyHistoricalQueryHead(head)) ||
        (conserveMemory && isHeavyMemoryQueryHead(head)) ||
        (isBulkyHistoricalQueryHead(head) &&
          (query.state.dataUpdatedAt === 0 || query.state.dataUpdatedAt < staleCutoffMs));
      if (shouldRemove) {
        queryCache.remove(query);
        removedQueries += 1;
      }
    }
  } catch {
    // Best-effort memory trimming must never throw.
  }

  if (reason === 'memoryWarning' || reason === 'manual') {
    try {
      clearEconomicCalendarCache();
    } catch {
      // Best-effort cache clearing.
    }
  }

  dispatchMemoryPressureTrim(reason);

  let gcInvoked = false;
  try {
    const globalWithGc = globalThis as {
      gc?: () => void;
      HermesInternal?: { gc?: () => void };
    };
    if (typeof globalWithGc.gc === 'function') {
      globalWithGc.gc();
      gcInvoked = true;
    } else if (typeof globalWithGc.HermesInternal?.gc === 'function') {
      globalWithGc.HermesInternal.gc();
      gcInvoked = true;
    }
  } catch {
    // Production Hermes release builds may not expose explicit GC; ignore safely.
  }

  return { removedQueries, gcInvoked };
}

/**
 * Returns read-only diagnostics about memory pressure trim activity across the app.
 * Combines memoryPressure diagnostics with app-specific cache states.
 */
export function getAppMemoryDiagnostics(): {
  memoryPressure: ReturnType<typeof getMemoryPressureDiagnostics>;
} {
  return {
    memoryPressure: getMemoryPressureDiagnostics(),
  };
}

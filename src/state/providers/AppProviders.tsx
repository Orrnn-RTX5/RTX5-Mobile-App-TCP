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
import { bindNativeInteractionLifecycle } from '../../utils/interactionLifecycle';
import {
  abortAllInFlightTimedFetches,
  isAbortOrLifecycleSuspensionError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
} from '../../utils/apiLatency';
import { abortInFlightGatewayLatencyProbe } from '../connectionLatency';
import { abortInFlightSuperAdminLogoFetches } from '../../api/superAdminBrokerLogos';
import { abortStartupIoPrewarmFetch } from '../../utils/startupIoPrewarm';
import { clearEconomicCalendarCache } from '../../api/economicCalendar';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import { dispatchMemoryPressureTrim, type MemoryPressureReason } from '../../utils/memoryPressure';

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
let resetPendingIosScrollQueryCallbacks = () => {};

if (Platform.OS === 'android' || Platform.OS === 'ios') {
  const pendingIosScrollQueryCallbacks = new Set<() => void>();
  let iosScrollQueryUnsubscribe: (() => void) | null = null;
  let flushBatchTimer: ReturnType<typeof setTimeout> | null = null;
  let flushBatchRaf: number | null = null;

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
    if (pendingIosScrollQueryCallbacks.size === 0 || isIosScrollPaused()) {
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
    if (pendingIosScrollQueryCallbacks.size > 0 && !isIosScrollPaused()) {
      // Yield a real display frame between query chunks so post-scroll settle
      // never causes a multi-chunk thundering-herd hitch on iPhone.
      scheduleNextQueryBatchFrame();
    }
  };

  const flushIosScrollQueryCallbacks = () => {
    if (pendingIosScrollQueryCallbacks.size === 0 || isIosScrollPaused()) {
      return;
    }
    // Stagger query observer flushing 1 frame behind live-quote row commits
    // so scroll-end settle stays smooth across 60/120Hz frames.
    if (flushBatchTimer === null && flushBatchRaf === null) {
      flushBatchTimer = setTimeout(() => {
        flushBatchTimer = null;
        scheduleNextQueryBatchFrame();
      }, 24);
    }
  };

  resetPendingIosScrollQueryCallbacks = () => {
    clearFlushBatchTimer();
    pendingIosScrollQueryCallbacks.clear();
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
      if (!iosScrollQueryUnsubscribe) {
        iosScrollQueryUnsubscribe = subscribeIosScrollPause((paused) => {
          if (!paused) {
            iosScrollQueryUnsubscribe?.();
            iosScrollQueryUnsubscribe = null;
            flushIosScrollQueryCallbacks();
          }
        });
      }
      return;
    }
    setTimeout(callback, 0);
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
function shouldRetryQuery(failureCount: number, error: unknown) {
  // Never retry intentionally aborted requests or fire retries while suspended in background / OTA reload (`RTX5-MOBILE-6`, `RTX5-MOBILE-4`).
  if (
    isAbortOrLifecycleSuspensionError(error) ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
    return false;
  }

  // Look up the HTTP status code on the error, if any.
  const status = getQueryErrorStatus(error);

  // Never retry permanent 4xx client errors (e.g., 400, 401, 403, 404), except 408 (Timeout) and 429 (Rate Limit).
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }

  // Retry transient network or 5xx/408/429 errors at most once (`failureCount === 0`).
  return failureCount < 1;
}

// Global singleton React Query client shared across all screens and session-reset utilities.
export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Keep fetched data fresh for 5 seconds so quick tab/screen switches reuse cached data.
      staleTime: 5_000,

      // Retain unused query cache entries in memory for 3 minutes before garbage collection
      // so large historical/candle payloads do not linger across tab switches on mobile devices.
      gcTime: 3 * 60_000,

      // Use the status-aware retry rule defined above.
      retry: shouldRetryQuery,

      // Disable automatic refetch on window focus, background intervals, and NetInfo reconnect flaps so
      // foregroundSessionRecovery stays the single coordinated resume path (prevents
      // thundering-herd query refetches and background socket leaks on iOS/Android).
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchIntervalInBackground: false,
    },
    mutations: {
      // Never auto-retry mutations (such as placing or closing orders) to prevent duplicate executions.
      retry: 0,
    },
  },
});

// Root provider component that wraps the entire app tree with gesture, safe-area, query cache, and notification banner support.
export function AppProviders({ children }: PropsWithChildren) {
  // Bind native OS lifecycle listeners once when the root provider mounts.
  useEffect(() => {
    // Restore UI touch ownership first (on AppState change or Android blur/focus) before query polling resumes.
    // This UI recovery also runs for logged-out guests and never waits for auth token validation.
    const unbindInteractions = bindNativeInteractionLifecycle(Platform.OS, AppState);

    // Connect native foreground/background transitions to React Query's `focusManager`.
    const unbindQueryFocus = bindNativeQueryFocus(Platform.OS, AppState, focusManager);

    // Connect native network reachability to React Query's `onlineManager` so offline
    // devices pause background retry storms until connectivity returns.
    let unbindOnlineManager = () => {};
    if (Platform.OS !== 'web') {
      let disposedOnline = false;
      onlineManager.setEventListener((setOnline) => {
        const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
          if (!disposedOnline) {
            setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
          }
        });
        void NetInfo.fetch()
          .then((state) => {
            if (!disposedOnline) {
              setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
            }
          })
          .catch(() => {
            // Keep default online state if initial NetInfo probe fails.
          });
        return () => {
          disposedOnline = true;
          unsubscribeNetInfo();
        };
      });
      unbindOnlineManager = () => {
        disposedOnline = true;
        onlineManager.setEventListener(() => undefined);
      };
    }

    const isHeavyMemoryQueryHead = (head: unknown): boolean =>
      head === 'candles' ||
      head === 'deals' ||
      head === 'accountDeals' ||
      head === 'positionHistory' ||
      head === 'ordersByLogin' ||
      head === 'accountOrders' ||
      head === 'equityHistory' ||
      head === 'transactions' ||
      head === 'history' ||
      head === 'orders' ||
      head === 'market' ||
      head === 'instrument' ||
      head === 'alerts';

    const trimInactiveQueryCaches = (reason: MemoryPressureReason) => {
      try {
        appQueryClient.removeQueries({
          type: 'inactive',
          predicate: (query) => {
            const head = query.queryKey[0];
            return (
              head === 'candles' ||
              head === 'deals' ||
              head === 'accountDeals' ||
              head === 'positionHistory' ||
              head === 'ordersByLogin' ||
              head === 'accountOrders' ||
              head === 'equityHistory' ||
              head === 'transactions' ||
              head === 'history' ||
              head === 'orders' ||
              head === 'market' ||
              head === 'instrument' ||
              head === 'alerts'
            );
          },
        });
      } catch {
        // Best-effort memory trimming must never throw.
      }
      if (reason === 'memoryWarning') {
        clearEconomicCalendarCache();
      }
      dispatchMemoryPressureTrim(reason);
    };

    // On iOS, proactively shed inactive caches + hidden retained trees when the OS
    // raises a memory warning so Jetsam is far less likely to terminate the app.
    const memoryWarningSubscription = Platform.OS === 'ios'
      ? AppState.addEventListener('memoryWarning', () => {
        trimInactiveQueryCaches('memoryWarning');
      })
      : null;

    // Sync initial background network gate immediately on mount.
    if (Platform.OS !== 'web') {
      setTimedFetchBackgroundSuspended(AppState.currentState === 'background');
    }

    // On both iOS and Android, immediately gate new background reads, cancel in-flight
    // HTTP/Query/probe tasks (preventing iOS reclaimed-socket SIGPIPE crashes on resume,
    // `RTX5-MOBILE-6` / `RTX5-MOBILE-3`), and trim non-essential caches when entering
    // true background so dirty RAM drops immediately instead of triggering OS background kills.
    const backgroundTrimSubscription = Platform.OS !== 'web'
      ? AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          setTimedFetchBackgroundSuspended(true);
          abortInFlightGatewayLatencyProbe();
          abortInFlightSuperAdminLogoFetches();
          abortStartupIoPrewarmFetch();
          abortAllInFlightTimedFetches();
          void appQueryClient.cancelQueries().catch(() => undefined);
          trimInactiveQueryCaches('background');
        } else if (state === 'active') {
          setTimedFetchBackgroundSuspended(false);
        }
      })
      : null;

    // Periodic foreground idle sweep: every 90s while active, prune inactive stale heavy queries
    // (>90s old, zero active observers) and trim excess symbol candle caches so long 1-2h sessions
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
        const staleCutoffMs = Date.now() - 90_000;
        try {
          appQueryClient.removeQueries({
            type: 'inactive',
            predicate: (query) =>
              isHeavyMemoryQueryHead(query.queryKey[0]) &&
              query.state.dataUpdatedAt > 0 &&
              query.state.dataUpdatedAt < staleCutoffMs,
          });
          candleMemoryCache.trimToRecent(6);
        } catch {
          // Best-effort foreground housekeeping must never throw.
        }
      }, 90_000);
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

    // Clean up native listeners and any queued scroll query callbacks when unmounting.
    return () => {
      unbindInteractions();
      unbindQueryFocus();
      unbindOnlineManager();
      memoryWarningSubscription?.remove();
      backgroundTrimSubscription?.remove();
      idleSweepStateSubscription?.remove();
      stopForegroundIdleSweep();
      resetPendingIosScrollQueryCallbacks();
    };
  }, []);

  return (
    // Full-screen UI container that enables native gesture recognition across all child screens and sheets.
    <GestureHandlerRootView style={{ flex: 1 }}>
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

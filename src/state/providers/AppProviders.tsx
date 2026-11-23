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

// TanStack React Query focus controller, cache client class, notification scheduler, and React context provider.
import { focusManager, notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

// React `PropsWithChildren` type for wrapper components and `useEffect` hook for lifecycle setup.
import { PropsWithChildren, useEffect } from 'react';

// React Native `AppState` (foreground/background detector) and `Platform` (`'ios' | 'android' | 'web'`).
import { AppState, Platform } from 'react-native';

// Root native view required by `react-native-gesture-handler` to capture and coordinate touch gestures in the UI.
import { GestureHandlerRootView } from 'react-native-gesture-handler';

// Safe-area context provider and synchronous boot metrics so UI insets are known before the first frame paints.
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';

// Logic helper that syncs React Native `AppState` with React Query's `focusManager`.
import { bindNativeQueryFocus } from './nativeQueryFocus';

// Lifecycle helper that resets stuck UI touch/press states when the app blurs, backgrounds, or resumes.
import { bindNativeInteractionLifecycle } from '../../utils/interactionLifecycle';

// Floating top UI alert banner that shows triggered/cancelled pending order notifications.
import { PendingOrderEventBanner } from '../../ui/components/PendingOrderEventBanner';

// Smooth frame-by-frame Android IME inset host (replaces legacy 1-frame adjustResize snap).
import { AndroidKeyboardInsetHost } from '../../ui/components/AndroidKeyboardInsetHost';
import { deferUntilAndroidKeyboardGlideSettled } from '../../ui/components/androidKeyboardGlideState';

// On Android and iOS, defer TanStack Query observer notifications across active
// keyboard open/close glides so background REST polls (positions, orders,
// account, candles) never trigger mid-glide Fabric ShadowTree commits.
if (Platform.OS === 'android' || Platform.OS === 'ios') {
  notifyManager.setScheduler((callback) => {
    if (deferUntilAndroidKeyboardGlideSettled(callback)) {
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

      // Retain unused query cache entries in memory for 10 minutes before garbage collection.
      gcTime: 10 * 60_000,

      // Use the status-aware retry rule defined above.
      retry: shouldRetryQuery,

      // Disable automatic refetch on window focus so foreground recovery remains controlled.
      refetchOnWindowFocus: false,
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

    // Clean up both native listeners when the root provider unmounts.
    return () => { unbindInteractions(); unbindQueryFocus(); };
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

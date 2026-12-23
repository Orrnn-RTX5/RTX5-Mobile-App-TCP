// =============================================================================
// FILE: src/utils/startupIoPrewarm.ts
//
// WHAT THIS FILE DOES:
//   Ultra-lightweight read-only native I/O prewarmer invoked from `entry-classic.js`
//   immediately BEFORE `require('expo-router/build/qualified-entry')` evaluates
//   the app route tree.
//
//   Dispatches 4 read-only native calls onto background OS threads while Hermes
//   evaluates Expo Router and `app/_layout.tsx` on the JS thread:
//     1. `AsyncStorage.getItem('rtx5-user-preferences-v2')`
//     2. `getSecureItemAsync('rtx5_active_broker_session_manifest_v2')`
//     3. `getSecureItemAsync('rtx5_auth_credential_bundle_v1')`
//     4. `GET http://127.0.0.1:18404/api/tcp-client/status` (local Go bridge status)
//
//   Stores handoff promises in pure-TS `startupIoCache.ts` so by the time
//   `RootLayout` mounts, all 4 reads have settled in memory (~0ms I/O wait).
// =============================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import {
  applyIosLoopbackConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from './apiLatency';
import { getSecureItemAsync, isNativeSecureStoragePlatform } from './secureStorage';
import {
  USER_PREFERENCES_STORAGE_KEY,
  isPrewarmedTcpBridgeStatusInvalidated,
  setPrefetchedUserPreferencesPromise,
  setPrewarmedTcpBridgeStatusPromise,
  setPrewarmedTcpBridgeStatusValue,
  type PrewarmedTcpBridgeStatus,
} from './startupIoCache';

const ACTIVE_BROKER_SESSION_MANIFEST_STORAGE_KEY = 'rtx5_active_broker_session_manifest_v2';
const AUTH_CREDENTIAL_BUNDLE_STORAGE_KEY = 'rtx5_auth_credential_bundle_v1';
const LOCAL_TCP_BRIDGE_STATUS_URL = 'http://127.0.0.1:18404/api/tcp-client/status';
const STARTUP_BRIDGE_STATUS_TIMEOUT_MS = 450;

let startupIoPrewarmed = false;
let activeStartupBridgeProbeController: AbortController | null = null;

/**
 * True when this raw startup fetch must not launch: the timed-fetch background
 * gate or OTA reload quiesce is active, or the native AppState itself is in
 * the background (or transient iOS inactive). The AppState part matters on
 * cold start, because prewarm runs before AppProviders has set the
 * timed-fetch flags. An unknown currentState is treated as not suspended.
 */
export function isStartupPrewarmLifecycleSuspended(): boolean {
  return (
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    AppState?.currentState === 'background' ||
    (Platform.OS === 'ios' && AppState?.currentState === 'inactive')
  );
}

/** Aborts the cold-start `/api/tcp-client/status` prewarm fetch if still in flight (`RTX5-MOBILE-6` / `RTX5-MOBILE-4`). */
export function abortStartupIoPrewarmFetch(): void {
  const controller = activeStartupBridgeProbeController;
  activeStartupBridgeProbeController = null;
  if (!controller) return;
  try {
    controller.abort();
  } catch {
    // Ignore abort listener errors during lifecycle teardown.
  }
}

/**
 * Starts read-only startup AsyncStorage, SecureStore, and local TCP bridge
 * status reads in parallel before the heavy route tree finishes evaluating.
 */
export function prewarmStartupIo(): void {
  if (startupIoPrewarmed || Platform.OS === 'web') {
    return;
  }
  startupIoPrewarmed = true;

  // 1. Kick off core userPreferences AsyncStorage read first in the SQLite queue.
  try {
    setPrefetchedUserPreferencesPromise(
      AsyncStorage.getItem(USER_PREFERENCES_STORAGE_KEY).catch(() => null),
    );
  } catch {
    setPrefetchedUserPreferencesPromise(null);
  }

  // 2 & 3. Pre-populate `secureStorage`'s in-memory read cache for manifest + credentials.
  if (isNativeSecureStoragePlatform()) {
    void getSecureItemAsync(ACTIVE_BROKER_SESSION_MANIFEST_STORAGE_KEY).catch(() => null);
    void getSecureItemAsync(AUTH_CREDENTIAL_BUNDLE_STORAGE_KEY).catch(() => null);
  }

  // 4. Probe local loopback Go bridge `/api/tcp-client/status` (~2ms, zero internet I/O).
  if (
    typeof globalThis.fetch === 'function' &&
    !isPrewarmedTcpBridgeStatusInvalidated() &&
    !isStartupPrewarmLifecycleSuspended() &&
    !isTimedFetchBackgroundSuspended() &&
    !isTimedFetchOtaReloadQuiesced()
  ) {
    setPrewarmedTcpBridgeStatusPromise(
      (async (): Promise<PrewarmedTcpBridgeStatus | null> => {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        activeStartupBridgeProbeController = controller;
        const timer = controller
          ? setTimeout(() => controller.abort(), STARTUP_BRIDGE_STATUS_TIMEOUT_MS)
          : null;
        try {
          // Re-check immediately before the raw fetch: suspension may have
          // engaged between the outer launch check and this request.
          if (isStartupPrewarmLifecycleSuspended()) {
            return null;
          }
          const response = await globalThis.fetch(
            LOCAL_TCP_BRIDGE_STATUS_URL,
            applyIosLoopbackConnectionCloseHeader(LOCAL_TCP_BRIDGE_STATUS_URL, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal: controller?.signal,
            }),
          );
          if (!response.ok || isPrewarmedTcpBridgeStatusInvalidated()) {
            return null;
          }
          const status: unknown = await response.json();
          if (!status || typeof status !== 'object' || isPrewarmedTcpBridgeStatusInvalidated()) {
            return null;
          }
          const record = status as Record<string, unknown>;
          const brokerId = typeof record.broker_id === 'string' ? record.broker_id.trim() : '';
          const targetTcp = typeof record.target_tcp === 'string' ? record.target_tcp.trim() : '';
          if (!targetTcp) {
            return null;
          }
          const snapshot: PrewarmedTcpBridgeStatus = {
            brokerId,
            targetTcp,
            fetchedAtMs: Date.now(),
          };
          setPrewarmedTcpBridgeStatusValue(snapshot);
          return snapshot;
        } catch {
          return null;
        } finally {
          if (activeStartupBridgeProbeController === controller) {
            activeStartupBridgeProbeController = null;
          }
          if (timer !== null) {
            clearTimeout(timer);
          }
        }
      })(),
    );
  }
}

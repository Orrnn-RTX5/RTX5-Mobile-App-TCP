// =============================================================================
// FILE: src/hooks/useTcpStatusPoller.ts
// PURPOSE: Battery-safe React Native hook that coordinates `AppState` and
//   `@react-native-community/netinfo` with the shared `/api/tcp-client/status`
//   poller (`connectionLatency.ts`) and `useConnectionTelemetryStore`.
//
// BEHAVIOR:
//   - Active ONLY when `enabled` is true (mounted on focused Quotes / Chart).
//   - Pauses immediately when `AppState !== 'active'` or device is offline
//     (`NetInfo`), aborting any in-flight request.
//   - Immediately refreshes `/api/tcp-client/status` upon returning to
//     foreground or recovering network connectivity.
// =============================================================================

import { useCallback, useEffect } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import {
  probeGatewayLatencyOnce,
  setConnectionNetworkOnline,
  subscribeConnectionLatency,
} from '../state/connectionLatency';
import { interactionLifecycle } from '../utils/interactionLifecycle';
import { useAppForeground } from './useAppForeground';

export interface UseTcpStatusPollerOptions {
  /** Only poll while the owning screen (Quotes / Chart) is focused and visible. */
  enabled?: boolean;

  /** Optional explicit deployed server origin override (defaults to active broker session). */
  baseUrl?: string;

  /** Optional explicit broker ID header override (`X-Broker-ID`). */
  brokerId?: string;

  /** Optional RTX5 session ID header (`X-RTX5-Session`). */
  sessionId?: string;
}

const SHARED_PROBE_DEBOUNCE_MS = 1_500;

let sharedSubscribers = 0;
let sharedOnline = true;
let sharedAppState: AppStateStatus = AppState.currentState;
let sharedNetInfoUnsub: (() => void) | null = null;
let sharedAppStateSub: { remove: () => void } | null = null;
let sharedNetInfoFetchGeneration = 0;
let lastSharedProbeAt = 0;
let latestSharedProbeOptions: Omit<UseTcpStatusPollerOptions, 'enabled'> | undefined;

const isAppStateForeground = (state: AppStateStatus): boolean =>
  Platform.OS === 'ios' ? state !== 'background' : state === 'active';

const triggerSharedProbe = (
  options?: Omit<UseTcpStatusPollerOptions, 'enabled'>,
  force = false,
): Promise<void> => {
  if (!sharedOnline || !interactionLifecycle.isForeground() || !isAppStateForeground(sharedAppState)) {
    return Promise.resolve();
  }
  const now = Date.now();
  if (!force && now - lastSharedProbeAt < SHARED_PROBE_DEBOUNCE_MS) {
    return Promise.resolve();
  }
  lastSharedProbeAt = now;
  return probeGatewayLatencyOnce(options);
};

const acquireSharedTcpStatusLifecycle = (
  options?: Omit<UseTcpStatusPollerOptions, 'enabled'>,
): (() => void) => {
  if (options?.baseUrl || options?.brokerId || options?.sessionId) {
    latestSharedProbeOptions = options;
  }

  sharedSubscribers += 1;
  if (sharedSubscribers === 1) {
    sharedAppState = AppState.currentState;
    const fetchGeneration = ++sharedNetInfoFetchGeneration;

    void NetInfo.fetch()
      .then((state) => {
        if (fetchGeneration !== sharedNetInfoFetchGeneration || sharedSubscribers === 0) {
          return;
        }
        const online = Boolean(state.isConnected && state.isInternetReachable !== false);
        sharedOnline = online;
        setConnectionNetworkOnline(online);
      })
      .catch(() => {
        // Keep current online state if NetInfo probe fails in a test/dev environment.
      });

    sharedNetInfoUnsub = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      sharedOnline = online;
      setConnectionNetworkOnline(online);
      if (online && interactionLifecycle.isForeground() && isAppStateForeground(sharedAppState)) {
        void triggerSharedProbe(latestSharedProbeOptions);
      }
    });

    sharedAppStateSub = AppState.addEventListener('change', (nextState) => {
      // On iOS, ignore brief 'inactive' overlays (alerts, Face ID, Control Center).
      if (Platform.OS === 'ios' && nextState === 'inactive') {
        return;
      }
      sharedAppState = nextState;
      if (nextState === 'active' && sharedOnline && interactionLifecycle.isForeground()) {
        void triggerSharedProbe(latestSharedProbeOptions);
      }
    });
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    sharedSubscribers = Math.max(0, sharedSubscribers - 1);
    if (sharedSubscribers === 0) {
      sharedNetInfoFetchGeneration += 1;
      sharedNetInfoUnsub?.();
      sharedNetInfoUnsub = null;
      sharedAppStateSub?.remove();
      sharedAppStateSub = null;
      latestSharedProbeOptions = undefined;
    }
  };
};

export function useTcpStatusPoller({
  enabled = true,
  baseUrl,
  brokerId,
  sessionId,
}: UseTcpStatusPollerOptions = {}) {
  const appForeground = useAppForeground();
  const effectiveEnabled = enabled && appForeground;

  const refreshNow = useCallback(async () => {
    if (!effectiveEnabled) return;
    await triggerSharedProbe({ baseUrl, brokerId, sessionId }, true);
  }, [baseUrl, brokerId, effectiveEnabled, sessionId]);

  useEffect(() => {
    if (!effectiveEnabled) return;

    const unsubscribeLatency = subscribeConnectionLatency(() => {});
    const releaseSharedLifecycle = acquireSharedTcpStatusLifecycle({
      baseUrl,
      brokerId,
      sessionId,
    });

    if (baseUrl || brokerId || sessionId) {
      void triggerSharedProbe({ baseUrl, brokerId, sessionId });
    }

    return () => {
      unsubscribeLatency();
      releaseSharedLifecycle();
    };
  }, [baseUrl, brokerId, effectiveEnabled, sessionId]);

  return { refreshNow };
}

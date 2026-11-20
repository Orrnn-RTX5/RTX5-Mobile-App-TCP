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

import { useCallback, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import {
  probeGatewayLatencyOnce,
  setConnectionNetworkOnline,
  subscribeConnectionLatency,
} from '../state/connectionLatency';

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

export function useTcpStatusPoller({
  enabled = true,
  baseUrl,
  brokerId,
  sessionId,
}: UseTcpStatusPollerOptions = {}) {
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const isOnlineRef = useRef(true);

  const refreshNow = useCallback(async () => {
    if (!enabled) return;
    if (appStateRef.current !== 'active' || !isOnlineRef.current) return;
    await probeGatewayLatencyOnce({ baseUrl, brokerId, sessionId });
  }, [baseUrl, brokerId, enabled, sessionId]);

  useEffect(() => {
    if (!enabled) return;

    appStateRef.current = AppState.currentState;
    const unsubscribeLatency = subscribeConnectionLatency(() => {});

    let disposed = false;
    void NetInfo.fetch()
      .then((state) => {
        if (disposed) return;
        const online = Boolean(state.isConnected && state.isInternetReachable !== false);
        isOnlineRef.current = online;
        setConnectionNetworkOnline(online);
      })
      .catch(() => {
        // Keep current online state if NetInfo probe fails in a test/dev environment.
      });

    const unsubNet = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      isOnlineRef.current = online;
      setConnectionNetworkOnline(online);
      if (online && appStateRef.current === 'active') {
        void probeGatewayLatencyOnce({ baseUrl, brokerId, sessionId });
      }
    });

    const appSub = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;
      if (nextState === 'active' && isOnlineRef.current) {
        void probeGatewayLatencyOnce({ baseUrl, brokerId, sessionId });
      }
    });

    if (baseUrl || brokerId || sessionId) {
      void probeGatewayLatencyOnce({ baseUrl, brokerId, sessionId });
    }

    return () => {
      disposed = true;
      unsubscribeLatency();
      appSub.remove();
      unsubNet();
    };
  }, [baseUrl, brokerId, enabled, sessionId]);

  return { refreshNow };
}

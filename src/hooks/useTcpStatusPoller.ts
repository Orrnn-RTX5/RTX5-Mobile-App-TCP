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
import { AppState, Platform, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import {
  probeGatewayLatencyOnce,
  setConnectionNetworkOnline,
  subscribeConnectionLatency,
} from '../state/connectionLatency';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';
import { interactionLifecycle } from '../utils/interactionLifecycle';
import {
  isOfflineNetwork,
  updateNetworkQualityFromNetInfo,
} from '../utils/networkQuality';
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
const FOREGROUND_RESUME_PROBE_STAGGER_MS = 350;

let sharedSubscribers = 0;
let sharedOnline = true;
let sharedAppState: AppStateStatus = AppState.currentState;
let sharedNetInfoUnsub: (() => void) | null = null;
let sharedAppStateSub: { remove: () => void } | null = null;
let sharedResumeProbeTimer: ReturnType<typeof setTimeout> | null = null;
let sharedResumeProbeToken = 0;
let sharedNetInfoFetchGeneration = 0;
let lastSharedProbeAt = 0;
let latestSharedProbeOptions: Omit<UseTcpStatusPollerOptions, 'enabled'> | undefined;

const clearSharedResumeProbeTimer = () => {
  sharedResumeProbeToken += 1;
  if (sharedResumeProbeTimer !== null) {
    clearTimeout(sharedResumeProbeTimer);
    sharedResumeProbeTimer = null;
  }
};

const scheduleSharedResumeProbe = (
  options?: Omit<UseTcpStatusPollerOptions, 'enabled'>,
): number => {
  // Deduplicate foreground-return 350ms stagger timers across rapid AppState
  // transitions and multiple mounted screen subscribers so duplicate probe
  // timers can never stack.
  clearSharedResumeProbeTimer();
  const token = sharedResumeProbeToken;
  sharedResumeProbeTimer = setTimeout(() => {
    if (sharedResumeProbeToken !== token) return;
    sharedResumeProbeTimer = null;
    if (
      sharedSubscribers > 0 &&
      sharedOnline &&
      interactionLifecycle.isForeground() &&
      isAppStateForeground(sharedAppState)
    ) {
      void triggerSharedProbe(options ?? latestSharedProbeOptions);
    }
  }, FOREGROUND_RESUME_PROBE_STAGGER_MS);
  return token;
};

const isAppStateForeground = (state: AppStateStatus): boolean =>
  state === 'active';

const triggerSharedProbe = (
  options?: Omit<UseTcpStatusPollerOptions, 'enabled'>,
  force = false,
): Promise<void> => {
  if (
    !sharedOnline ||
    isOfflineNetwork() ||
    !interactionLifecycle.isForeground() ||
    !isAppStateForeground(sharedAppState) ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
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
        updateNetworkQualityFromNetInfo(state);
        const online = Boolean(state.isConnected && state.isInternetReachable !== false);
        sharedOnline = online;
        setConnectionNetworkOnline(online);
      })
      .catch(() => {
        // Keep current online state if NetInfo probe fails in a test/dev environment.
      });

    sharedNetInfoUnsub = NetInfo.addEventListener((state) => {
      updateNetworkQualityFromNetInfo(state);
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      sharedOnline = online;
      setConnectionNetworkOnline(online);
      if (online && interactionLifecycle.isForeground() && isAppStateForeground(sharedAppState)) {
        void triggerSharedProbe(latestSharedProbeOptions);
      }
    });

    sharedAppStateSub = AppState.addEventListener('change', (nextState) => {
      // On iOS, ignore brief 'inactive' overlays (alerts, Face ID, Control Center),
      // but cancel any pending resume stagger timer so swipe-home never fires a late probe.
      if (Platform.OS === 'ios' && nextState === 'inactive') {
        clearSharedResumeProbeTimer();
        return;
      }
      sharedAppState = nextState;
      if (nextState !== 'active') {
        clearSharedResumeProbeTimer();
        return;
      }
      if (sharedOnline && interactionLifecycle.isForeground()) {
        // Stagger foreground-return probe by 350ms so Frame 0 paints cleanly
        // without competing against `bootstrapApp()`.
        scheduleSharedResumeProbe(latestSharedProbeOptions);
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
      clearSharedResumeProbeTimer();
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
  const prevAppForegroundRef = useRef(appForeground);
  const effectiveEnabled = enabled && appForeground;

  const refreshNow = useCallback(async () => {
    if (!effectiveEnabled) return;
    await triggerSharedProbe({ baseUrl, brokerId, sessionId }, true);
  }, [baseUrl, brokerId, effectiveEnabled, sessionId]);

  useEffect(() => {
    const wasForeground = prevAppForegroundRef.current;
    prevAppForegroundRef.current = appForeground;
    if (!effectiveEnabled) return;

    const unsubscribeLatency = subscribeConnectionLatency(() => {});
    const releaseSharedLifecycle = acquireSharedTcpStatusLifecycle({
      baseUrl,
      brokerId,
      sessionId,
    });

    let scheduledResumeToken: number | null = null;
    if (baseUrl || brokerId || sessionId) {
      if (!wasForeground && appForeground) {
        scheduledResumeToken = scheduleSharedResumeProbe({ baseUrl, brokerId, sessionId });
      } else {
        void triggerSharedProbe({ baseUrl, brokerId, sessionId });
      }
    }

    return () => {
      if (scheduledResumeToken !== null && sharedResumeProbeToken === scheduledResumeToken) {
        clearSharedResumeProbeTimer();
      }
      unsubscribeLatency();
      releaseSharedLifecycle();
    };
  }, [appForeground, baseUrl, brokerId, effectiveEnabled, sessionId]);

  return { refreshNow };
}

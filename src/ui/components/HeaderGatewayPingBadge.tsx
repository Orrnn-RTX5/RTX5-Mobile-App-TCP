// =============================================================================
// FILE: src/ui/components/HeaderGatewayPingBadge.tsx
// PURPOSE: Compact live RTT readout (`RTT : 0.1ms`, `RTT : 24ms`, `RTT : --`)
//   displayed on the right side of the 3-bar navigation menu icon (`AppMenuIcon`)
//   exclusively on the Quotes and Chart screens.
//
// DATA & PERFORMANCE:
//   - Backed by `useConnectionTelemetryStore` + `useTcpStatusPoller`:
//     * Primary (Hop A): `/api/tcp-client/status` wire RTT (`avg_rtt_ms` > `rtt_ms`,
//       3 s foreground-only polling, 15 s freshness guard, `X-Broker-ID`).
//     * Fallback (Hop B): WebSocket JSON `ping` -> `pong` RTT (60 s freshness guard).
//     * Immediately clears to `RTT : --` on offline, disconnect, or broker switch.
//   - Isolated inside `React.memo` so 1 s freshness ticks and 3 s RTT updates
//     never re-render `AppHeader`, the Chart WebView, or Quotes watchlist rows.
//   - Focus-gated via `active` prop or `NavigationContext` so hidden retained
//     tabs run zero timers and zero network polling.
//   - `pointerEvents="none"` ensures touches near the 3-bar menu icon still
//     activate the hamburger drawer trigger cleanly.
// =============================================================================

import React, { memo, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View, Platform, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useAppForeground } from '../../hooks/useAppForeground';
import { isIosScrollPaused } from '../../utils/iosScrollPauseState';
import { isAndroidKeyboardGlidePaused } from './androidKeyboardGlideState';
import { isOfflineNetwork, subscribeNetworkQuality } from '../../utils/networkQuality';
import { useTcpStatusPoller } from '../../hooks/useTcpStatusPoller';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import {
  computeNextRttExpiryDelayMs,
  formatWireLatency,
  isHealthyRtt,
  resolveDisplayedRttMs,
} from '../../utils/rttFormat';
import { useTheme } from '../theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';

type HeaderGatewayPingBadgeProps = {
  /** Optional explicit focus/visibility gate; defaults to navigation screen focus. */
  active?: boolean;

  /** Optional text style override for spacing/alignment beside `AppMenuIcon`. */
  style?: StyleProp<TextStyle>;
};

const useSafeNavigationFocused = (explicitActive: boolean | undefined): boolean => {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState<boolean>(() => (
    explicitActive !== undefined
      ? explicitActive
      : navigation
        ? navigation.isFocused()
        : true
  ));

  useEffect(() => {
    if (explicitActive !== undefined) {
      setFocused(explicitActive);
      return;
    }

    if (!navigation) {
      setFocused(true);
      return;
    }

    setFocused(navigation.isFocused());
    const unsubscribeFocus = navigation.addListener('focus', () => setFocused(true));
    const unsubscribeBlur = navigation.addListener('blur', () => setFocused(false));

    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [explicitActive, navigation]);

  return explicitActive !== undefined ? explicitActive : focused;
};

export const HeaderGatewayPingBadge = memo(function HeaderGatewayPingBadge({
  active,
  style,
}: HeaderGatewayPingBadgeProps) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();
  const isFocused = useSafeNavigationFocused(active);
  const appForeground = useAppForeground();
  const isLiveActive = isFocused && appForeground;
  const [expiryTick, setExpiryTick] = useState(0);

  // Activate battery-safe 3 s `/api/tcp-client/status` polling + NetInfo/AppState only while focused and foregrounded.
  useTcpStatusPoller({ enabled: isLiveActive });

  // Narrow store subscription to a single primitive display string (`"offline"` or
  // `"<valueText>|<healthyFlag>"`) so 3 s TCP polls and WS pongs with identical
  // formatted RTT text bail out at Zustand's Object.is check without re-rendering.
  const telemetryDisplayKey = useConnectionTelemetryStore((s) => {
    if (!isLiveActive) return 'idle';
    if (!s.isOnline || s.connectionState === 'offline') return 'offline';
    const sampleNow = Math.max(expiryTick, Date.now(), s.tcpStatusFetchedAt ?? 0, s.wsLatencyMeasuredAt ?? 0);
    const { latencyMs } = resolveDisplayedRttMs({
      connectionState: s.connectionState,
      now: sampleNow,
      tcpStatus: s.tcpStatus,
      tcpStatusFetchedAt: s.tcpStatusFetchedAt,
      wsLastLatencyMs: s.wsLastLatencyMs,
      wsLatencyMeasuredAt: s.wsLatencyMeasuredAt,
    });
    if (latencyMs === null) return '--|0';
    return `${formatWireLatency(latencyMs)}|${isHealthyRtt(latencyMs) ? 1 : 0}`;
  });

  const subscribeNetwork = useCallback(
    (listener: () => void) => (isLiveActive ? subscribeNetworkQuality(listener) : () => {}),
    [isLiveActive],
  );
  const getNetworkOffline = useCallback(
    () => (isLiveActive ? isOfflineNetwork() : false),
    [isLiveActive],
  );
  const networkOffline = useSyncExternalStore(
    subscribeNetwork,
    getNetworkOffline,
    getNetworkOffline,
  );
  const isOffline = telemetryDisplayKey === 'offline' || networkOffline;

  // Imperatively track a single exact-expiry timeout via store subscription so fresh
  // RTT samples reset the staleness deadline without triggering React re-renders.
  // Defers briefly during active iOS scrolling so ScrollView/Chart gestures see zero renders.
  useEffect(() => {
    if (!isLiveActive) return;

    let retryId: ReturnType<typeof setTimeout> | null = null;
    const clearScheduled = () => {
      if (retryId !== null) {
        clearTimeout(retryId);
        retryId = null;
      }
    };

    const armExpiryTimer = () => {
      clearScheduled();
      const s = useConnectionTelemetryStore.getState();
      const sampleNow = Math.max(Date.now(), s.tcpStatusFetchedAt ?? 0, s.wsLatencyMeasuredAt ?? 0);
      const delayMs = computeNextRttExpiryDelayMs({
        connectionState: s.connectionState,
        now: sampleNow,
        tcpStatus: s.tcpStatus,
        tcpStatusFetchedAt: s.tcpStatusFetchedAt,
        wsLastLatencyMs: s.wsLastLatencyMs,
        wsLatencyMeasuredAt: s.wsLatencyMeasuredAt,
      });
      if (delayMs === null) return;

      const scheduleTick = (waitMs: number) => {
        retryId = setTimeout(() => {
          retryId = null;
          if ((Platform.OS === 'ios' && isIosScrollPaused()) || isAndroidKeyboardGlidePaused()) {
            scheduleTick(1_000);
            return;
          }
          setExpiryTick(Date.now());
        }, waitMs);
      };

      scheduleTick(delayMs);
    };

    armExpiryTimer();
    const unsubscribe = useConnectionTelemetryStore.subscribe(armExpiryTimer);

    return () => {
      unsubscribe();
      clearScheduled();
    };
  }, [isLiveActive, expiryTick]);

  if (isOffline) {
    const offlineDotColor = isDark ? '#F59E0B' : '#D97706';
    const offlineTextColor = isDark ? '#FBBF24' : '#B45309';

    return (
      <View
        pointerEvents="none"
        style={[styles.offlineRow, style as StyleProp<ViewStyle>]}
      >
        <View style={[styles.offlineDot, { backgroundColor: offlineDotColor }]} />
        <Text
          numberOfLines={1}
          allowFontScaling={false}
          style={[styles.badge, styles.value, { color: offlineTextColor }]}
        >
          {t('Offline')}
        </Text>
      </View>
    );
  }

  const sepIdx = telemetryDisplayKey.indexOf('|');
  const valueText = sepIdx >= 0 ? telemetryDisplayKey.slice(0, sepIdx) : '--';
  const isHealthy = sepIdx >= 0 && telemetryDisplayKey.slice(sepIdx + 1) === '1';
  const valueColor = valueText === '--'
    ? T.textMuted
    : isHealthy
      ? (isDark ? '#4ADE80' : '#16A34A')
      : (isDark ? '#FACC15' : '#CA8A04');

  return (
    <Text
      pointerEvents="none"
      numberOfLines={1}
      allowFontScaling={false}
      style={[styles.badge, { color: T.textMuted }, style]}
    >
      {`${t('Ping')} : `}
      <Text style={[styles.value, { color: valueColor }]}>
        {valueText}
      </Text>
    </Text>
  );
});

const styles = StyleSheet.create({
  badge: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 14,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  value: {
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },
  offlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 14,
    flexShrink: 0,
  },
  offlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});

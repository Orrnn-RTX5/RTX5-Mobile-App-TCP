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

import React, { memo, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, Platform, type StyleProp, type TextStyle } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useAppForeground } from '../../hooks/useAppForeground';
import { isIosScrollPaused } from '../../utils/iosScrollPauseState';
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
  const [now, setNow] = useState(Date.now);

  // Activate battery-safe 3 s `/api/tcp-client/status` polling + NetInfo/AppState only while focused and foregrounded.
  useTcpStatusPoller({ enabled: isLiveActive });

  const connectionState = useConnectionTelemetryStore((s) => s.connectionState);
  const tcpStatus = useConnectionTelemetryStore((s) => s.tcpStatus);
  const tcpStatusFetchedAt = useConnectionTelemetryStore((s) => s.tcpStatusFetchedAt);
  const wsLastLatencyMs = useConnectionTelemetryStore((s) => s.wsLastLatencyMs);
  const wsLatencyMeasuredAt = useConnectionTelemetryStore((s) => s.wsLatencyMeasuredAt);

  // Sync clock on activation or fresh sample arrival without running a 1Hz polling timer.
  useEffect(() => {
    if (!isLiveActive) return;
    setNow(Date.now());
  }, [isLiveActive, connectionState, tcpStatusFetchedAt, wsLatencyMeasuredAt]);

  // Schedule a single exact-expiry timeout only when a fresh RTT sample could age out.
  // Defers briefly during active iOS scrolling so ScrollView/Chart gestures see zero renders.
  useEffect(() => {
    if (!isLiveActive) return;
    const delayMs = computeNextRttExpiryDelayMs({
      connectionState,
      now,
      tcpStatus,
      tcpStatusFetchedAt,
      wsLastLatencyMs,
      wsLatencyMeasuredAt,
    });
    if (delayMs === null) return;

    let retryId: ReturnType<typeof setTimeout> | null = null;
    const scheduleTick = (waitMs: number) => {
      retryId = setTimeout(() => {
        if (Platform.OS === 'ios' && isIosScrollPaused()) {
          scheduleTick(1_000);
          return;
        }
        setNow(Date.now());
      }, waitMs);
    };

    scheduleTick(delayMs);
    return () => {
      if (retryId !== null) clearTimeout(retryId);
    };
  }, [isLiveActive, connectionState, now, tcpStatus, tcpStatusFetchedAt, wsLastLatencyMs, wsLatencyMeasuredAt]);

  const { latencyMs } = useMemo(
    () =>
      resolveDisplayedRttMs({
        connectionState,
        now,
        tcpStatus,
        tcpStatusFetchedAt,
        wsLastLatencyMs,
        wsLatencyMeasuredAt,
      }),
    [connectionState, now, tcpStatus, tcpStatusFetchedAt, wsLastLatencyMs, wsLatencyMeasuredAt],
  );

  const valueText = latencyMs === null ? '--' : formatWireLatency(latencyMs);
  const valueColor = latencyMs === null
    ? T.textMuted
    : isHealthyRtt(latencyMs)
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
});

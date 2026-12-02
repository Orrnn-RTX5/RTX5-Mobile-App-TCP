// =============================================================================
// FILE: src/ui/components/ChartConnectionBadge.tsx
// PURPOSE: Live Connection Status & RTT indicator pill (`● Connected 0.1ms`)
//   with tappable Connection Details Bottom Sheet / Modal.
//
// SCOPE: Rendered ONLY on the Quotes screen and Chart screen (never on Trade,
//   History, Settings, or other screens).
//
// PERFORMANCE:
//   - Isolated inside `React.memo` and backed by `useConnectionTelemetryStore`
//     so 1 s freshness ticks and 3 s RTT polls NEVER re-render the Chart
//     candlestick WebView or Quotes watchlist rows.
//   - Completely pauses its 1 s freshness timer and `/api/tcp-client/status`
//     polling whenever `active` is `false` (hidden retained tabs).
//   - Uses `fontVariant: ['tabular-nums']` so changing RTT digits never cause
//     horizontal header jitter.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { FastPressable as Pressable } from './FastPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppForeground } from '../../hooks/useAppForeground';
import { isIosScrollPaused } from '../../utils/iosScrollPauseState';
import { useTcpStatusPoller } from '../../hooks/useTcpStatusPoller';
import { useTranslation } from '../../i18n/useTranslation';
import { performConnectionNetworkRescan } from '../../services/connectionNetworkRescan';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { getPublicBrokerContext } from '../../state/publicBrokerContext';
import { useIsDarkTheme } from '../../state/themeMode';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import {
  computeNextRttExpiryDelayMs,
  formatDetailedRtt,
  resolveConnectionStatusVisual,
  resolveDisplayedRttMs,
} from '../../utils/rttFormat';
import { useTheme } from '../theme/useTheme';
import { MODAL_SUPPORTED_ORIENTATIONS } from '../overlayModalProps';
import { FastPressable } from './FastPressable';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';

export interface ChartConnectionBadgeProps {
  /** Must be `true` only while the owning screen (Quotes or Chart) is focused. */
  active: boolean;

  /** Optional custom reconnect handler; defaults to `performConnectionNetworkRescan`. */
  onReconnect?: () => void;

  /** Optional Trade API state override; defaults to telemetry store value. */
  tradeApiState?: 'ready' | 'syncing' | 'error';

  /** Optional outer pill style override for alignment on Quotes / Chart headers. */
  style?: StyleProp<ViewStyle>;

  /** Compact visual mode for tight Chart / Quotes strips. */
  compact?: boolean;
}

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;

export const ChartConnectionBadge = memo(function ChartConnectionBadge({
  active,
  onReconnect = performConnectionNetworkRescan,
  tradeApiState: explicitTradeApiState,
  style,
  compact = false,
}: ChartConnectionBadgeProps) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { t } = useTranslation();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const appForeground = useAppForeground();
  const isLiveActive = active && appForeground;

  // Activate battery-safe 3s `/api/tcp-client/status` polling + NetInfo/AppState only while focused and foregrounded.
  useTcpStatusPoller({ enabled: isLiveActive });

  const connectionState = useConnectionTelemetryStore((s) => s.connectionState);
  const isStale = useConnectionTelemetryStore((s) => s.isStale);
  const tcpStatus = useConnectionTelemetryStore((s) => s.tcpStatus);
  const tcpStatusFetchedAt = useConnectionTelemetryStore((s) => s.tcpStatusFetchedAt);
  const wsLastLatencyMs = useConnectionTelemetryStore((s) => s.wsLastLatencyMs);
  const wsLatencyMeasuredAt = useConnectionTelemetryStore((s) => s.wsLatencyMeasuredAt);
  const storeTradeApiState = useConnectionTelemetryStore((s) => s.tradeApiState);
  const accountStreamState = useConnectionTelemetryStore((s) => s.accountStreamState);

  const tradeApiState = explicitTradeApiState ?? storeTradeApiState;

  // Close the details sheet whenever the owning screen blurs.
  useEffect(() => {
    if (!active) {
      setSheetOpen(false);
    }
  }, [active]);

  // Sync clock on activation or fresh sample arrival without running a 1Hz polling timer.
  useEffect(() => {
    if (!isLiveActive) {
      return;
    }
    setNow(Date.now());
  }, [isLiveActive, connectionState, tcpStatusFetchedAt, wsLatencyMeasuredAt]);

  // Schedule a single exact-expiry timeout only when a fresh TCP (15s) or WS (60s)
  // sample can age out, deferring briefly during active iOS scrolling.
  useEffect(() => {
    if (!isLiveActive) {
      return;
    }
    const delayMs = computeNextRttExpiryDelayMs({
      connectionState,
      now,
      tcpStatus,
      tcpStatusFetchedAt,
      wsLastLatencyMs,
      wsLatencyMeasuredAt,
    });
    if (delayMs === null) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    const scheduleTick = (waitMs: number) => {
      timerId = setTimeout(() => {
        if (Platform.OS === 'ios' && isIosScrollPaused()) {
          scheduleTick(1_000);
          return;
        }
        setNow(Date.now());
      }, waitMs);
    };

    scheduleTick(delayMs);
    return () => {
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [isLiveActive, connectionState, now, tcpStatus, tcpStatusFetchedAt, wsLastLatencyMs, wsLatencyMeasuredAt]);

  const { latencyMs, wireRttMs, wsLatencyMs } = useMemo(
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

  const visual = useMemo(
    () =>
      resolveConnectionStatusVisual({
        connectionState,
        isStale,
        latencyMs,
        isDark,
      }),
    [connectionState, isDark, isStale, latencyMs],
  );

  const brokerLabel = useMemo(() => {
    if (tcpStatus?.broker_name) return tcpStatus.broker_name;
    if (tcpStatus?.broker_id) return tcpStatus.broker_id;
    const sessionBroker = captureActiveBrokerSession()?.session.brokerId;
    if (sessionBroker) return sessionBroker;
    return getPublicBrokerContext()?.name ?? null;
  }, [tcpStatus?.broker_id, tcpStatus?.broker_name]);

  const handleOpenSheet = useCallback(() => {
    setNow(Date.now());
    setSheetOpen(true);
  }, []);

  const handleCloseSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  const handleRescan = useCallback(() => {
    setSheetOpen(false);
    onReconnect();
  }, [onReconnect]);

  const pillBg = isDark ? 'rgba(30, 34, 45, 0.88)' : 'rgba(15, 23, 42, 0.06)';
  const pillBorder = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.10)';
  const pillTextColor = isDark ? '#E5E7EB' : '#0F172A';

  const sheetBg = isDark ? '#1E222D' : '#FFFFFF';
  const sheetBorder = isDark ? '#3A3E4A' : 'rgba(15, 23, 42, 0.12)';
  const titleColor = isDark ? '#F3F4F6' : '#0F172A';
  const labelColor = isDark ? '#9CA3AF' : '#64748B';
  const monoColor = isDark ? '#E5E7EB' : '#0F172A';
  const rttFooterBg = isDark ? '#161921' : '#F1F5F9';

  return (
    <>
      <FastPressable
        onPress={handleOpenSheet}
        hitSlop={HIT_SLOP}
        unstable_pressDelay={0}
        latencyLabel="connection.rttBadge.open"
        accessibilityRole="button"
        accessibilityLabel={`${t('Connection status')}: ${visual.pillLabel}`}
        style={[
          styles.pill,
          compact && styles.pillCompact,
          { backgroundColor: pillBg, borderColor: pillBorder },
          style,
        ]}
      >
        <View style={[styles.dot, { backgroundColor: visual.dotColor }]} />
        <Ionicons
          name={visual.iconName}
          size={compact ? 11 : 12}
          color={visual.dotColor}
          allowFontScaling={false}
        />
        <Text
          style={[
            styles.pillText,
            compact && styles.pillTextCompact,
            { color: pillTextColor },
          ]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {visual.pillLabel}
        </Text>
      </FastPressable>

      {sheetOpen ? (
        <Modal
          visible
          transparent
          animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
          presentationStyle="overFullScreen"
          onRequestClose={handleCloseSheet}
          supportedOrientations={MODAL_SUPPORTED_ORIENTATIONS}
        >
        <Pressable style={styles.backdrop} onPress={handleCloseSheet}>
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: sheetBg,
                borderColor: sheetBorder,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              },
              Platform.OS === 'ios' && {
                width: '100%',
                maxWidth: 520,
                alignSelf: 'center',
                maxHeight: Math.max(220, windowHeight - insets.top - 24),
                paddingLeft: 16 + insets.left,
                paddingRight: 16 + insets.right,
              },
            ]}
            onPress={() => {}}
          >
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentContainerStyle={styles.sheetScrollContent}
            >
              <View style={styles.sheetHeader}>
                <View style={styles.sheetTitleGroup}>
                  <View style={[styles.dotLarge, { backgroundColor: visual.dotColor }]} />
                  <Text style={[styles.sheetTitle, { color: titleColor }]}>
                    {t('Connection Details')}
                  </Text>
                </View>
                <Pressable
                  onPress={handleCloseSheet}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('Close')}
                >
                  <Ionicons name="close" size={20} color={T.textMuted} />
                </Pressable>
              </View>

              <View style={styles.row}>
                <Text style={[styles.label, { color: labelColor }]}>{t('Status')}</Text>
                <Text style={[styles.value, { color: visual.dotColor }]}>
                  {visual.statusDetailLabel}
                </Text>
              </View>

              {brokerLabel ? (
                <View style={styles.row}>
                  <Text style={[styles.label, { color: labelColor }]}>{t('Broker')}</Text>
                  <Text style={[styles.monoValue, { color: monoColor }]} numberOfLines={1}>
                    {brokerLabel}
                  </Text>
                </View>
              ) : null}

              {tcpStatus?.target_tcp ? (
                <View style={styles.row}>
                  <Text style={[styles.label, { color: labelColor }]}>
                    {t('Broker TCP Server')}
                  </Text>
                  <Text style={[styles.monoValue, { color: monoColor }]}>
                    {tcpStatus.target_tcp}
                  </Text>
                </View>
              ) : null}

              <View style={styles.row}>
                <Text style={[styles.label, { color: labelColor }]}>{t('Trade API')}</Text>
                <Text style={[styles.monoValue, { color: monoColor }]}>
                  {tradeApiState === 'error' ? 'REST error' : tradeApiState}
                </Text>
              </View>

              <View style={styles.row}>
                <Text style={[styles.label, { color: labelColor }]}>{t('Account Stream')}</Text>
                <Text style={[styles.monoValue, { color: monoColor }]}>
                  {connectionState === 'connected' ? accountStreamState : 'polling'}
                </Text>
              </View>

              {wireRttMs !== null && wsLatencyMs !== null ? (
                <>
                  <View style={styles.row}>
                    <Text style={[styles.label, { color: labelColor }]}>
                      Broker Wire RTT (Server ↔ :4443)
                    </Text>
                    <Text style={[styles.monoValue, { color: monoColor }]}>
                      {wireRttMs.toFixed(2)} ms
                    </Text>
                  </View>
                  <View style={styles.row}>
                    <Text style={[styles.label, { color: labelColor }]}>
                      Device Network RTT (Phone ↔ Server)
                    </Text>
                    <Text style={[styles.monoValue, { color: monoColor }]}>
                      {wsLatencyMs.toFixed(2)} ms
                    </Text>
                  </View>
                </>
              ) : null}

              <View style={[styles.rttFooter, { backgroundColor: rttFooterBg }]}>
                <Text style={[styles.rttFooterText, { color: visual.rttColor }]}>
                  {formatDetailedRtt(latencyMs)}
                </Text>
              </View>

              <FastPressable
                style={styles.rescanBtn}
                onPress={handleRescan}
                latencyLabel="connection.rttBadge.rescan"
                accessibilityRole="button"
                accessibilityLabel={t('Network Rescan')}
              >
                <Ionicons name="refresh-outline" size={15} color="#FFFFFF" />
                <Text style={styles.rescanBtnText}>{t('Network Rescan')}</Text>
              </FastPressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  pillCompact: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    gap: 4,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  dotLarge: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  pillText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 15,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
  },
  pillTextCompact: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 14,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  sheetScrollContent: {
    gap: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sheetTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.medium,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  label: {
    fontSize: FONT_SIZE.md,
    flexShrink: 1,
  },
  value: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
  },
  monoValue: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  rttFooter: {
    marginTop: 4,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  rttFooterText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },
  rescanBtn: {
    marginTop: 4,
    backgroundColor: '#2962FF',
    borderRadius: 8,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  rescanBtnText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});

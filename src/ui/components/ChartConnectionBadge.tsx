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
import { OVERLAY_MODAL_PROPS } from '../overlayModalProps';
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

const ChartConnectionDetailsModal = memo(function ChartConnectionDetailsModal({
  explicitTradeApiState,
  onClose,
  onRescan,
}: {
  explicitTradeApiState?: 'ready' | 'syncing' | 'error';
  onClose: () => void;
  onRescan: () => void;
}) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { t } = useTranslation();

  const connectionState = useConnectionTelemetryStore((s) => s.connectionState);
  const isStale = useConnectionTelemetryStore((s) => s.isStale);
  const tcpStatus = useConnectionTelemetryStore((s) => s.tcpStatus);
  const tcpStatusFetchedAt = useConnectionTelemetryStore((s) => s.tcpStatusFetchedAt);
  const wsLastLatencyMs = useConnectionTelemetryStore((s) => s.wsLastLatencyMs);
  const wsLatencyMeasuredAt = useConnectionTelemetryStore((s) => s.wsLatencyMeasuredAt);
  const storeTradeApiState = useConnectionTelemetryStore((s) => s.tradeApiState);
  const accountStreamState = useConnectionTelemetryStore((s) => s.accountStreamState);

  const tradeApiState = explicitTradeApiState ?? storeTradeApiState;
  const sampleNow = Math.max(Date.now(), tcpStatusFetchedAt ?? 0, wsLatencyMeasuredAt ?? 0);

  const { latencyMs, wireRttMs, wsLatencyMs } = useMemo(
    () =>
      resolveDisplayedRttMs({
        connectionState,
        now: sampleNow,
        tcpStatus,
        tcpStatusFetchedAt,
        wsLastLatencyMs,
        wsLatencyMeasuredAt,
      }),
    [connectionState, sampleNow, tcpStatus, tcpStatusFetchedAt, wsLastLatencyMs, wsLatencyMeasuredAt],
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

  const sheetBg = isDark ? '#1E222D' : '#FFFFFF';
  const sheetBorder = isDark ? '#3A3E4A' : 'rgba(15, 23, 42, 0.12)';
  const titleColor = isDark ? '#F3F4F6' : '#0F172A';
  const labelColor = isDark ? '#9CA3AF' : '#64748B';
  const monoColor = isDark ? '#E5E7EB' : '#0F172A';
  const rttFooterBg = isDark ? '#161921' : '#F1F5F9';

  return (
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: sheetBg,
              borderColor: sheetBorder,
              width: '100%',
              maxWidth: 520,
              alignSelf: 'center',
              maxHeight: Math.max(220, windowHeight - insets.top - 24),
              paddingBottom: Math.max(insets.bottom, 16) + 8,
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
                onPress={onClose}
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
              onPress={onRescan}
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
  );
});

export const ChartConnectionBadge = memo(function ChartConnectionBadge({
  active,
  onReconnect = performConnectionNetworkRescan,
  tradeApiState: explicitTradeApiState,
  style,
  compact = false,
}: ChartConnectionBadgeProps) {
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [expiryTick, setExpiryTick] = useState(0);
  const appForeground = useAppForeground();
  const isLiveActive = active && appForeground;

  // Activate battery-safe 3s `/api/tcp-client/status` polling + NetInfo/AppState only while focused and foregrounded.
  useTcpStatusPoller({ enabled: isLiveActive });

  // Narrow closed-pill subscription to a single primitive display signature so 3s TCP polls
  // and WS pongs with identical visible pill text/dot/icon skip React re-renders completely.
  const pillDisplaySignature = useConnectionTelemetryStore((s) => {
    const sampleNow = Math.max(expiryTick, Date.now(), s.tcpStatusFetchedAt ?? 0, s.wsLatencyMeasuredAt ?? 0);
    const { latencyMs } = resolveDisplayedRttMs({
      connectionState: s.connectionState,
      now: sampleNow,
      tcpStatus: s.tcpStatus,
      tcpStatusFetchedAt: s.tcpStatusFetchedAt,
      wsLastLatencyMs: s.wsLastLatencyMs,
      wsLatencyMeasuredAt: s.wsLatencyMeasuredAt,
    });
    const visual = resolveConnectionStatusVisual({
      connectionState: s.connectionState,
      isStale: s.isStale,
      latencyMs,
      isDark,
    });
    return `${visual.dotColor}|${visual.iconName}|${visual.pillLabel}`;
  });

  // Close the details sheet whenever the owning screen blurs.
  useEffect(() => {
    if (!active) {
      setSheetOpen(false);
    }
  }, [active]);

  // Imperatively track a single exact-expiry timeout via store subscription so fresh
  // TCP (15s) or WS (60s) samples reset staleness without re-rendering unchanged pill text.
  useEffect(() => {
    if (!isLiveActive) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    const clearScheduled = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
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
      if (delayMs === null) {
        return;
      }

      const scheduleTick = (waitMs: number) => {
        timerId = setTimeout(() => {
          timerId = null;
          if (Platform.OS === 'ios' && isIosScrollPaused()) {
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

  const handleOpenSheet = useCallback(() => {
    setExpiryTick(Date.now());
    setSheetOpen(true);
  }, []);

  const handleCloseSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  const handleRescan = useCallback(() => {
    setSheetOpen(false);
    onReconnect();
  }, [onReconnect]);

  const [dotColor, iconName, pillLabel] = pillDisplaySignature.split('|') as [
    string,
    React.ComponentProps<typeof Ionicons>['name'],
    string,
  ];

  const pillBg = isDark ? 'rgba(30, 34, 45, 0.88)' : 'rgba(15, 23, 42, 0.06)';
  const pillBorder = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.10)';
  const pillTextColor = isDark ? '#E5E7EB' : '#0F172A';

  return (
    <>
      <FastPressable
        onPress={handleOpenSheet}
        hitSlop={HIT_SLOP}
        unstable_pressDelay={0}
        latencyLabel="connection.rttBadge.open"
        accessibilityRole="button"
        accessibilityLabel={`${t('Connection status')}: ${pillLabel}`}
        style={[
          styles.pill,
          compact && styles.pillCompact,
          { backgroundColor: pillBg, borderColor: pillBorder },
          style,
        ]}
      >
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <Ionicons
          name={iconName}
          size={compact ? 11 : 12}
          color={dotColor}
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
          {pillLabel}
        </Text>
      </FastPressable>

      {sheetOpen ? (
        <Modal
          {...OVERLAY_MODAL_PROPS}
          visible
          transparent
          animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
          onRequestClose={handleCloseSheet}
        >
          <ChartConnectionDetailsModal
            explicitTradeApiState={explicitTradeApiState}
            onClose={handleCloseSheet}
            onRescan={handleRescan}
          />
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

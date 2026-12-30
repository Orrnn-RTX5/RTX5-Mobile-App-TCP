import React, { useEffect, useState } from 'react';
import { Animated, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { triggerReplayHapticImpact } from '../haptics';
import { useReplayModalCardAnimation } from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import type { ReplaySessionSummary } from '../types';
import { useReplayStore } from '../useReplayStore';

function formatSigned(v: number, suffix = ''): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}${Math.abs(v).toFixed(2)}${suffix}`;
}

/**
 * Post-exit institutional performance report card displayed when a replay session
 * ends with closed trades or open positions.
 */
export const ReplaySessionSummaryModal: React.FC = () => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const insets = useSafeAreaInsets();

  const summary = useReplayStore((s) => s.summaryModal);
  const dismissSummaryModal = useReplayStore((s) => s.dismissSummaryModal);
  const [renderedSummary, setRenderedSummary] = useState<ReplaySessionSummary | null>(summary);

  useEffect(() => {
    if (summary) {
      setRenderedSummary(summary);
    }
  }, [summary]);

  const { mounted, backdropOpacity, contentAnimatedStyle } = useReplayModalCardAnimation(
    summary !== null,
    'card',
  );

  useEffect(() => {
    if (!mounted && summary === null) {
      setRenderedSummary(null);
    }
  }, [mounted, summary]);

  const activeSummary = summary ?? renderedSummary;
  if (!mounted || !activeSummary) return null;

  const surfaceBg = palette.sheetBg;
  const tileBg = palette.inputBg;
  const borderCol = palette.border;
  const borderSubtle = palette.borderSubtle;
  const textPrimary = palette.textPrimary;
  const textMuted = palette.textMuted;
  const accent = palette.accent;

  const netColor =
    activeSummary.netPnL > 0 ? palette.profit : activeSummary.netPnL < 0 ? palette.loss : textPrimary;
  const heroBg =
    activeSummary.netPnL > 0 ? palette.profitSoft : activeSummary.netPnL < 0 ? palette.lossSoft : tileBg;

  const profitFactorText =
    activeSummary.profitFactor === null
      ? '—'
      : activeSummary.profitFactor === Number.POSITIVE_INFINITY
        ? '∞'
        : activeSummary.profitFactor.toFixed(2);

  const profitFactorColor =
    activeSummary.profitFactor === null
      ? textMuted
      : activeSummary.profitFactor >= 1
        ? palette.profit
        : palette.loss;

  const stats: Array<{ label: string; value: string; color?: string }> = [
    {
      label: 'Starting Balance',
      value: `${activeSummary.initialBalance.toFixed(2)} ${activeSummary.currency}`,
    },
    {
      label: 'Ending Balance',
      value: `${activeSummary.finalBalance.toFixed(2)} ${activeSummary.currency}`,
    },
    {
      label: 'Final Equity',
      value: `${activeSummary.finalEquity.toFixed(2)} ${activeSummary.currency}`,
    },
    {
      label: 'Total Trades',
      value: String(activeSummary.totalTrades),
    },
    {
      label: 'Wins / Losses',
      value: `${activeSummary.winningTrades}W / ${activeSummary.losingTrades}L`,
    },
    {
      label: 'Win Rate',
      value: `${activeSummary.winRatePercent.toFixed(1)}%`,
      color: activeSummary.winRatePercent >= 50 ? palette.profit : textPrimary,
    },
    {
      label: 'Realized P&L',
      value: `${formatSigned(activeSummary.realizedPnL)} ${activeSummary.currency}`,
      color:
        activeSummary.realizedPnL > 0
          ? palette.profit
          : activeSummary.realizedPnL < 0
            ? palette.loss
            : textPrimary,
    },
    {
      label: 'Unrealized / Comm.',
      value: `${formatSigned(activeSummary.floatingPnL)} / -${activeSummary.totalCommission.toFixed(2)}`,
    },
    {
      label: 'Max Drawdown',
      value: `${activeSummary.maxDrawdown.toFixed(2)} (${activeSummary.maxDrawdownPercent.toFixed(2)}%)`,
      color: activeSummary.maxDrawdown > 0 ? palette.loss : textPrimary,
    },
    {
      label: 'Profit Factor',
      value: profitFactorText,
      color: profitFactorColor,
    },
    {
      label: 'Open Pos. at Exit',
      value: String(activeSummary.openPositionsAtExit),
    },
  ];

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType="none"
      onRequestClose={dismissSummaryModal}
    >
      <View
        pointerEvents={summary !== null ? 'auto' : 'none'}
        style={[
          styles.backdrop,
          {
            paddingTop: Math.max(IS_IOS ? 20 : 16, insets.top + 12),
            paddingBottom: Math.max(IS_IOS ? 20 : 16, insets.bottom + 12),
            paddingLeft: Math.max(IS_IOS ? 20 : 16, insets.left + 12),
            paddingRight: Math.max(IS_IOS ? 20 : 16, insets.right + 12),
          },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFillObject, { backgroundColor: palette.backdrop, opacity: backdropOpacity }]}
        />
        <Animated.View
          needsOffscreenAlphaCompositing={false}
          style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }, contentAnimatedStyle]}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
          >
            <View style={styles.header}>
              <View>
                <Text style={[styles.kicker, { color: accent }]}>REPLAY SESSION SUMMARY</Text>
                <Text style={[styles.title, { color: textPrimary }]}>
                  {activeSummary.symbol}
                  {activeSummary.timeframe ? ` · ${activeSummary.timeframe}` : ''}
                </Text>
              </View>
              <Pressable
                onPress={dismissSummaryModal}
                hitSlop={8}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: palette.controlBg, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={16} color={palette.textSecondary} />
              </Pressable>
            </View>

            {/* Hero Net P&L + Return % */}
            <View style={[styles.heroBox, { backgroundColor: heroBg, borderColor: borderSubtle }]}>
              <Text style={[styles.heroLabel, { color: textMuted }]}>Net P&L</Text>
              <Text style={[styles.heroValue, { color: netColor }]}>
                {formatSigned(activeSummary.netPnL)} {activeSummary.currency}
              </Text>
              <Text style={[styles.heroReturn, { color: netColor }]}>
                Return {formatSigned(activeSummary.returnPercent, '%')}
              </Text>
            </View>

            {/* KPI Grid */}
            <View style={styles.grid}>
              {stats.map((item) => (
                <View
                  key={item.label}
                  style={[styles.tile, { backgroundColor: tileBg, borderColor: borderSubtle }]}
                >
                  <Text style={[styles.tileLabel, { color: textMuted }]}>{item.label}</Text>
                  <Text
                    style={[styles.tileValue, { color: item.color ?? textPrimary }]}
                    numberOfLines={1}
                  >
                    {item.value}
                  </Text>
                </View>
              ))}
            </View>

            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('light');
                dismissSummaryModal();
              }}
              style={[styles.doneBtn, { backgroundColor: accent }]}
            >
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: IS_IOS ? 20 : 16,
  },
  card: {
    borderRadius: IS_IOS ? 16 : 12,
    borderWidth: 1,
    padding: IS_IOS ? 18 : 14,
    maxHeight: '86%',
    zIndex: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: IS_IOS ? 12 : 10,
  },
  kicker: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.5,
    ...TEXT_METRICS,
  },
  title: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    fontWeight: FONT_WEIGHT.semibold,
    marginTop: 1,
    ...TEXT_METRICS,
  },
  heroBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 12 : 10,
    paddingHorizontal: IS_IOS ? 14 : 12,
    alignItems: 'center',
    marginBottom: IS_IOS ? 12 : 10,
    gap: IS_IOS ? 3 : 2,
  },
  heroLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  heroValue: {
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  heroReturn: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: IS_IOS ? 8 : 6,
    marginBottom: IS_IOS ? 14 : 10,
  },
  tile: {
    width: IS_IOS ? '48.5%' : '48.8%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 10 : 8,
    paddingHorizontal: IS_IOS ? 11 : 9,
    paddingVertical: IS_IOS ? 9 : 7,
    gap: IS_IOS ? 3 : 2,
  },
  tileLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  tileValue: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  doneBtn: {
    minHeight: IS_IOS ? 42 : 38,
    paddingVertical: 8,
    borderRadius: IS_IOS ? 10 : 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});

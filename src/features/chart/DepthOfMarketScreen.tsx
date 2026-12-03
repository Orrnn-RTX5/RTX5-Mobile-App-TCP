// ============================================================================
// FILE: src/features/chart/DepthOfMarketScreen.tsx
// ============================================================================
// Standalone Level 2 Depth of Market (DOM) screen routed at `/chart/dom`.
// Displays live bid/ask order book depth via `DepthOfMarketPanel` along with
// a compact live quote strip for the active symbol.
// ============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeSymbol } from '../../domain/symbols';
import { useTranslation } from '../../i18n/useTranslation';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketData } from '../../query/websocket';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { GDark, GLight, type ThemeColors } from '../../ui/theme/glass';
import { spacing } from '../../ui/theme/index';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { formatBackendPrice } from '../../utils/backendPrice';
import { safeRouterBack } from '../../utils/navigation';
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from '../../utils/quoteSpread';
import { DepthOfMarketPanel } from './DepthOfMarketPanel';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export function DepthOfMarketScreen() {
  const router = useRouter();
  const { symbol: routeSymbol } = useLocalSearchParams<{ symbol?: string | string[] }>();
  const chartSymbol = useUserPreferences((s) => s.chartSymbol);
  const symbol = (firstParam(routeSymbol) || chartSymbol || 'EURUSD').trim();
  const normalizedSymbol = useMemo(() => normalizeSymbol(symbol), [symbol]);

  const isScreenFocused = useIsFocused();
  const isDark = useIsDarkTheme();
  const T = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeDomStyles(T, isDark, insets.top, insets.bottom), [T, isDark, insets.top, insets.bottom]);

  const quoteSymbols = useMemo(() => (normalizedSymbol ? [normalizedSymbol] : []), [normalizedSymbol]);
  const marketQuotes = useMarketData(quoteSymbols, isScreenFocused && Boolean(normalizedSymbol));
  const quote = normalizedSymbol ? (marketQuotes[normalizedSymbol] ?? marketQuotes[symbol]) : undefined;
  const { data: instrumentMeta } = useInstrumentMeta(
    normalizedSymbol || symbol,
    isScreenFocused && Boolean(normalizedSymbol || symbol),
  );

  const bid = typeof quote?.bid === 'number' && Number.isFinite(quote.bid) ? quote.bid : null;
  const ask = typeof quote?.ask === 'number' && Number.isFinite(quote.ask) ? quote.ask : null;
  const explicitDigits =
    typeof instrumentMeta?.digits === 'number' && Number.isFinite(instrumentMeta.digits)
      ? instrumentMeta.digits
      : typeof quote?.digits === 'number' && Number.isFinite(quote.digits)
        ? quote.digits
        : undefined;
  const digits = resolveQuoteDisplayDigits(
    normalizedSymbol || symbol,
    bid ?? ask,
    explicitDigits,
    instrumentMeta?.point ?? quote?.point ?? quote?.tickSize,
  );
  const spreadPoints = bid !== null && ask !== null
    ? calculateQuoteSpreadPoints(bid, ask, digits) ?? null
    : null;

  return (
    <Screen style={styles.screen}>
      <View style={styles.header}>
        <FastPressable
          onPress={() => safeRouterBack(router, '/(tabs)/chart')}
          activateOnPressIn
          unstable_pressDelay={0}
          latencyLabel="chart.dom.back"
          hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>{t('Depth of Market')}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>{symbol}</Text>
        </View>
        <View style={styles.headerRightSpacer} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.quoteStrip}>
          <View style={styles.quoteMetric}>
            <Text style={styles.quoteLabel}>{t('Bid')}</Text>
            <Text style={[styles.quoteValue, { color: T.trading.buy.primary }]}>
              {bid !== null ? formatBackendPrice(bid, quote?.bidText, digits) : '--'}
            </Text>
          </View>
          <View style={styles.quoteMetricCenter}>
            <Text style={styles.quoteLabel}>{t('Spread')}</Text>
            <Text style={[styles.quoteValue, { color: T.text }]}>
              {spreadPoints !== null ? `${spreadPoints} pts` : '--'}
            </Text>
          </View>
          <View style={styles.quoteMetricRight}>
            <Text style={styles.quoteLabel}>{t('Ask')}</Text>
            <Text style={[styles.quoteValue, { color: T.trading.sell.primary }]}>
              {ask !== null ? formatBackendPrice(ask, quote?.askText, digits) : '--'}
            </Text>
          </View>
        </View>

        <DepthOfMarketPanel symbol={symbol} levels={12} active={isScreenFocused} T={T} isDark={isDark} />
      </ScrollView>
    </Screen>
  );
}

function makeDomStyles(T: ThemeColors, isDark: boolean, safeTop: number, safeBottom: number) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    flex: { flex: 1 },
    screen: {
      flex: 1,
      backgroundColor: isDark ? (GDark.bg ?? '#121212') : GLight.bg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: Math.max(safeTop, 0) + 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: borderColor,
    },
    backBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
    },
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 12,
    },
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    headerSub: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 1,
    },
    headerRightSpacer: {
      width: 38,
      height: 38,
    },
    content: {
      paddingTop: spacing.md,
      paddingBottom: Math.max(safeBottom, 16) + 24,
    },
    quoteStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginHorizontal: spacing.md,
      marginBottom: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      backgroundColor: cardBg,
    },
    quoteMetric: {
      flex: 1,
      alignItems: 'flex-start',
      gap: 2,
    },
    quoteMetricCenter: {
      flex: 1,
      alignItems: 'center',
      gap: 2,
    },
    quoteMetricRight: {
      flex: 1,
      alignItems: 'flex-end',
      gap: 2,
    },
    quoteLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    quoteValue: {
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },
  });
}

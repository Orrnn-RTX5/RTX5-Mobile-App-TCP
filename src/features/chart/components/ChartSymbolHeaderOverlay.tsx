// =============================================================================
// FILE: ChartSymbolHeaderOverlay.tsx
//
// The small header in the top left corner of a chart window: the symbol name (for example EURUSD),
// a small category badge (Forex, Metals...), the full name ("Euro vs US Dollar") and the O / H / L
// / C values of the newest candle (open, high, low, close prices). Tapping the header opens the
// symbol picker so the user can change the symbol. In "compact" mode (narrow split windows) it
// shows only the short symbol name. Used by AuxiliaryChartPane (the second chart window). The OHLC
// colors are also exported for other chart headers.
// =============================================================================

// Imports: translations, theme colors, icons, React, the candle type, symbol name helpers, the
// fast button and the price formatter.
import { useTranslation } from '../../../i18n/useTranslation';
import { GDark, GLight } from '../../../ui/theme/glass';
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { PreviewSourceCandle } from '../preview/chartPreviewShared';
import {
  resolveChartSymbolCategory,
  resolveChartSymbolFullName,
} from '../chartSymbolMetadata';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';

// Colors for the High value (green) and the Low value (red).
export const CHART_OHLC_HIGH_COLOR = GDark.trading.profit;
export const CHART_OHLC_LOW_COLOR = '#F23645';

/**
 * Props: the symbol, the newest candle (or null), digits, theme, which parts to show, compact
 * mode, the tap callback and a test id.
 */
export type ChartSymbolHeaderOverlayProps = Readonly<{
  symbol: string;
  candle: PreviewSourceCandle | null;
  displayDecimals: number;
  isDark: boolean;
  showTicker: boolean;
  showOHLC: boolean;
  compact?: boolean;
  onSymbolPress?: () => void;
  testID?: string;
}>;

/**
 * Symbol name and OHLC values shown over the top left of a chart. memo = skip redrawing when the
 * props did not change.
 */
export const ChartSymbolHeaderOverlay = memo(function ChartSymbolHeaderOverlay({
  symbol,
  candle,
  displayDecimals,
  isDark,
  showTicker,
  showOHLC,
  compact = false,
  onSymbolPress,
  testID = 'chart-symbol-header-overlay',
}: ChartSymbolHeaderOverlayProps) {
  // Function that translates texts into the user's language.
  const { t } = useTranslation();

  // Show the symbol without slashes (EUR/USD becomes EURUSD).
  const displaySymbol = symbol.replace(/\//g, '');

  // Full name and category of the symbol, worked out only when the symbol changes. useMemo =
  // remembers a calculated value and only recalculates when the listed inputs change.
  const fullName = useMemo(() => resolveChartSymbolFullName(symbol), [symbol]);
  const category = useMemo(() => resolveChartSymbolCategory(symbol), [symbol]);

  // Text colors for dark and light mode: main text, muted text, badge border.
  const neutralColor = isDark ? '#FFFFFF' : '#0F172A';
  const mutedColor = isDark ? '#94A3B8' : '#64748B';
  const borderColor = isDark ? '#334155' : '#CBD5E1';

  // Turns a price into display text in the same format the server uses.
  const formatValue = (value: number | null | undefined) => (
    formatBackendPrice(value, '--', displayDecimals)
  );

  // The four values to show, each with its letter and color: Open and Close in the normal text
  // color, High in green, Low in red.
  const ohlcItems = [
    { label: 'O', value: formatValue(candle?.open), color: neutralColor },
    { label: 'H', value: formatValue(candle?.high), color: isDark ? CHART_OHLC_HIGH_COLOR : GLight.trading.profit },
    { label: 'L', value: formatValue(candle?.low), color: CHART_OHLC_LOW_COLOR },
    { label: 'C', value: formatValue(candle?.close), color: neutralColor },
  ];
  const ohlcTotalChars = ohlcItems.reduce((sum, item) => sum + item.label.length + 1 + item.value.length, 0);
  const ohlcFittedTextStyle =
    ohlcTotalChars > 44
      ? { fontSize: FONT_SIZE.nano, lineHeight: LINE_HEIGHT.nano, letterSpacing: -0.3 }
      : ohlcTotalChars > 38
        ? { fontSize: FONT_SIZE.nano, lineHeight: LINE_HEIGHT.nano }
        : null;

  return (
    // Outer container passes through touches in empty horizontal space so only the
    // compact symbol dropdown row opens the symbol picker (never the wide OHLC row).
    <View
      style={[styles.root, compact && styles.rootCompact]}
      pointerEvents="box-none"
      testID={testID}
    >
      {/* Symbol part, only when the user turned the ticker on. */}
      {showTicker ? (
        <View collapsable={false} pointerEvents="box-none" style={styles.symbolTapTarget}>
          {/* Only the first line (symbol name, dropdown chevron, category badge) owns the tap target. */}
          <Pressable
            style={styles.symbolTapTarget}
            onPress={onSymbolPress}
            disabled={!onSymbolPress}
            accessibilityRole={onSymbolPress ? 'button' : undefined}
            accessible
            accessibilityLabel={`${displaySymbol}. ${showOHLC && candle ? `${t('Open')} ${formatValue(candle.open)}, ${t('High')} ${formatValue(candle.high)}, ${t('Low')} ${formatValue(candle.low)}, ${t('Close')} ${formatValue(candle.close)}.` : t('No market data')}`}
            accessibilityHint={onSymbolPress ? t('Select symbol') : undefined}
            testID={`${testID}-symbol`}
            activateOnPressIn
            hitSlop={8}
          >
            <View collapsable={false} style={styles.symbolRow}>
              <Text
                style={[styles.symbolText, compact && styles.symbolTextCompact, { color: neutralColor }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.2}
              >
                {displaySymbol}
              </Text>
              {onSymbolPress ? <Ionicons name="chevron-down" size={10} color={neutralColor} style={{ flexShrink: 0 }} /> : null}

              {/* Category badge (for example "Forex"), hidden in compact mode or when the category is
                  unknown. */}
              {!compact && category ? (
                <View style={[styles.categoryBadge, { borderColor }]}>
                  <Text style={[styles.categoryText, { color: mutedColor }]} numberOfLines={1}>
                    {category}
                  </Text>
                </View>
              ) : null}
            </View>
          </Pressable>

          {/* Second line: the full name of the symbol, non-interactive so long names never widen the dropdown hitbox. */}
          {!compact ? (
            <View pointerEvents="none">
              <Text style={[styles.fullNameText, { color: mutedColor }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.2}>
                {fullName}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* O / H / L / C row. Hidden in compact mode or when the user turned OHLC off. Always stays
          on a single line and non-interactive so it never widens the symbol dropdown tap area. */}
      {showOHLC && !compact ? (
        <View pointerEvents="none" style={[styles.ohlcRow, ohlcFittedTextStyle && { columnGap: 3 }]} testID={`${testID}-ohlc`}>
          {ohlcItems.map((item) => (
            <View key={item.label} style={styles.ohlcPair}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[styles.ohlcLabel, ohlcFittedTextStyle]}>
                {item.label}:
              </Text>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[styles.ohlcValue, ohlcFittedTextStyle, { color: item.color }]}>
                {item.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
});

// Styles of the header.
const styles = StyleSheet.create({
  // Outer box with small padding; less vertical padding in compact mode.
  root: {
    minWidth: 0,
    paddingHorizontal: 7,
    paddingVertical: 4,
    justifyContent: 'center',
  },

  rootCompact: {
    paddingVertical: 3,
  },

  // Symbol block and its first line (name, arrow, badge in one row).
  symbolTapTarget: {
    alignSelf: 'flex-start',
  },

  symbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
  },

  // Symbol name text; smaller and bolder in compact mode.
  // flexShrink: 0 + numeric maxWidth prevents RN 0.88 Android Fabric / Yoga 3.x
  // from collapsing the ticker to 0px beside the chevron inside an auto-width header.
  symbolText: {
    flexShrink: 0,
    maxWidth: 160,
    fontSize: FONT_SIZE.md,
    lineHeight: 16,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },

  symbolTextCompact: {
    fontSize: FONT_SIZE.micro,
    lineHeight: 13,
    fontWeight: FONT_WEIGHT.medium,
    maxWidth: 120,
    ...TEXT_METRICS,
  },

  // Small rounded badge with a thin border for the category.
  categoryBadge: {
    flexShrink: 0,
    marginLeft: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
  },

  categoryText: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Full name text under the symbol.
  fullNameText: {
    flexShrink: 0,
    maxWidth: 200,
    marginTop: 1,
    fontSize: FONT_SIZE.xs,
    lineHeight: 14,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },

  // The OHLC row: items kept strictly on a single horizontal line.
  ohlcRow: {
    minWidth: 0,
    marginTop: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    columnGap: 4,
  },

  // One "letter: value" pair that never shrinks.
  ohlcPair: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },

  // Gray letter (O, H, L, C) and the colored value next to it. Numbers use equal widths so they do
  // not jump when the price changes.
  ohlcLabel: {
    color: '#64748B',
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    ...TEXT_METRICS,
  },

  ohlcValue: {
    marginLeft: 1,
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    ...TEXT_METRICS,
  },
});

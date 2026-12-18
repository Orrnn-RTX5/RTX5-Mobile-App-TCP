// =============================================================================
// FILE: src/features/specification/Mt5PropertiesSurface.tsx
//
// Clean, flat MT5-style Symbol Properties list rendered inside
// `SymbolPropertiesScreen` (`/quotes/properties`).
//
// Visual contract:
// - Uses application Light and Dark theme colors (`useTheme()` / `GDark` / `GLight`)
// - Zero rounded card boxes, zero elevation/shadows, zero KPI grid, zero pills
// - Bold uppercase section headings with a thin hairline bottom divider
// - Exact MT5 sections in order:
//     PROPERTIES
//     SWAP RATES
//     COMMISSIONS
//     MARGIN RATE: INITIAL / MAINTENANCE (with per-lot Switch + left accent bar)
//     QUOTES SESSIONS
//     TRADES SESSIONS
// - Strict backend-only values: any field absent from the backend renders blank ('')
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { type ThemeColors, useTheme } from '../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT, TEXT_METRICS } from '../../ui/theme/typography';
import { buildMt5PropertiesModel } from './mt5PropertiesModel';
import {
  buildSymbolSpecificationSnapshot,
  EMPTY_SPECIFICATION_SNAPSHOT,
} from './symbolSpecificationModel';
import type { SpecificationRequestStatus } from './useSymbolSpecification';

export interface Mt5PropertiesSurfaceProps {
  symbol: string;
  instrument?: unknown;
  fallbackInstrument?: unknown;
  requestStatus?: SpecificationRequestStatus;
  onRetry?: () => void;
}

type Mt5Styles = ReturnType<typeof makeMt5Styles>;

const Mt5SectionHeader = React.memo(({
  title,
  styles,
}: {
  title: string;
  styles: Mt5Styles;
}) => (
  <View style={styles.sectionHeaderWrap}>
    <Text style={styles.sectionHeaderText} numberOfLines={1}>
      {title}
    </Text>
    <View style={styles.sectionDivider} />
  </View>
));

const Mt5Row = React.memo(({
  label,
  value,
  multiline = false,
  styles,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  styles: Mt5Styles;
}) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel} numberOfLines={1}>
      {label}
    </Text>
    <Text
      style={styles.rowValue}
      numberOfLines={multiline ? 4 : 1}
    >
      {value}
    </Text>
  </View>
));

export const Mt5PropertiesSurface: React.FC<Mt5PropertiesSurfaceProps> = React.memo(({
  symbol,
  instrument,
  fallbackInstrument,
  requestStatus = 'ready',
  onRetry,
}) => {
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => getCachedMt5Styles(T, isDark), [T, isDark]);

  const isRequestPending = requestStatus === 'loading' || requestStatus === 'idle';
  const [belowFoldReady, setBelowFoldReady] = useState(false);

  useEffect(() => {
    setBelowFoldReady(false);
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      if (!cancelled) {
        setBelowFoldReady(true);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [symbol]);

  const snapshot = useMemo(
    () =>
      isRequestPending && !instrument
        ? EMPTY_SPECIFICATION_SNAPSHOT
        : buildSymbolSpecificationSnapshot(instrument, fallbackInstrument),
    [fallbackInstrument, instrument, isRequestPending],
  );

  const model = useMemo(() => buildMt5PropertiesModel(snapshot), [snapshot]);

  const [showPerLot, setShowPerLot] = useState(model.marginRates.defaultShowPerLot);

  useEffect(() => {
    setShowPerLot(model.marginRates.defaultShowPerLot);
  }, [model.marginRates.defaultShowPerLot, symbol]);

  const isDegraded = requestStatus === 'error' || requestStatus === 'unavailable';
  const resolvedPerLotToggleLabel = model.marginRates.perLotCurrency
    ? t('Show values in {currency} per lot').replace('{currency}', model.marginRates.perLotCurrency)
    : t('Show values per lot');

  const switchTrackFalse = isDark ? 'rgba(255,255,255,0.20)' : '#CBD5E1';
  const switchTrackTrue = isDark ? 'rgba(52,125,255,0.45)' : 'rgba(37,99,235,0.35)';
  const switchThumbColor = showPerLot
    ? T.trading.buy.primary
    : isDark
      ? '#9CA3AF'
      : '#FFFFFF';

  return (
    <View style={styles.root} testID="mt5-properties-surface">
      {isDegraded ? (
        <View style={styles.degradedNotice}>
          <Ionicons name="information-circle-outline" size={16} color={T.textSub} />
          <Text style={styles.degradedNoticeText} numberOfLines={2}>
            {t('Showing available contract metadata. Live broker rules could not be refreshed.')}
          </Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              hitSlop={8}
              style={styles.retryButton}
              accessibilityRole="button"
              accessibilityLabel={t('Retry')}
            >
              <Text style={styles.retryButtonText}>{t('Retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* 1. PROPERTIES */}
      <View accessibilityLabel="Properties">
        <Mt5SectionHeader title={t('PROPERTIES')} styles={styles} />
        {model.propertyRows.map(row => (
          <Mt5Row
            key={row.key}
            label={t(row.label)}
            value={row.value ? t(row.value) : ''}
            multiline={row.multiline}
            styles={styles}
          />
        ))}
      </View>

      {belowFoldReady ? (
        <>
          {/* 2. SWAP RATES */}
          <View accessibilityLabel="Swap rates">
            <Mt5SectionHeader title={t('SWAP RATES')} styles={styles} />
            {model.swapRateRows.map(row => (
              <Mt5Row
                key={row.key}
                label={t(row.label)}
                value={row.value}
                styles={styles}
              />
            ))}
          </View>

          {/* 3. COMMISSIONS */}
          <View accessibilityLabel="Commissions">
            <Mt5SectionHeader title={t('COMMISSIONS')} styles={styles} />
            {model.commissionGroups.map(group => (
              <View key={group.key}>
                {group.banner ? (
                  <View style={styles.commissionBanner}>
                    <Text style={styles.commissionBannerText} numberOfLines={2}>
                      {group.banner}
                    </Text>
                  </View>
                ) : null}
                {group.rows.map(row => (
                  <Mt5Row
                    key={row.key}
                    label={row.left ? t(row.left) : ''}
                    value={row.right}
                    styles={styles}
                  />
                ))}
              </View>
            ))}
          </View>

          {/* 4. MARGIN RATE: INITIAL / MAINTENANCE */}
          <View accessibilityLabel="Margin rates">
            <Mt5SectionHeader title={t('MARGIN RATE: INITIAL / MAINTENANCE')} styles={styles} />

            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel} numberOfLines={1}>
                {resolvedPerLotToggleLabel}
              </Text>
              <Switch
                value={showPerLot}
                onValueChange={setShowPerLot}
                trackColor={{ false: switchTrackFalse, true: switchTrackTrue }}
                thumbColor={switchThumbColor}
                ios_backgroundColor={switchTrackFalse}
                accessibilityLabel={resolvedPerLotToggleLabel}
              />
            </View>

            <Mt5Row
              label={t('Type')}
              value={model.marginRates.typeValue ? t(model.marginRates.typeValue) : ''}
              styles={styles}
            />

            <View style={styles.marginIndentedGroup}>
              {model.marginRates.rows.map(row => {
                const displayValue = showPerLot ? row.perLotDisplay : row.rawDisplay;
                const rowLabel = row.range ? `${t(row.label)} (${row.range})` : t(row.label);
                return (
                  <View key={row.key} style={styles.marginIndentedRow}>
                    <Text style={styles.rowLabel} numberOfLines={1}>
                      {rowLabel}
                    </Text>
                    <Text style={styles.rowValue} numberOfLines={1}>
                      {displayValue}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* 5. QUOTES SESSIONS */}
          <View accessibilityLabel="Quotes sessions">
            <Mt5SectionHeader title={t('QUOTES SESSIONS')} styles={styles} />
            {model.quotesSessionRows.map(row => (
              <Mt5Row
                key={row.key}
                label={t(row.label)}
                value={row.value}
                multiline={row.multiline}
                styles={styles}
              />
            ))}
          </View>

          {/* 6. TRADES SESSIONS */}
          <View accessibilityLabel="Trades sessions">
            <Mt5SectionHeader title={t('TRADES SESSIONS')} styles={styles} />
            {model.tradesSessionRows.map(row => (
              <Mt5Row
                key={row.key}
                label={t(row.label)}
                value={row.value}
                multiline={row.multiline}
                styles={styles}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
});

const cachedMt5DarkStyles = new WeakMap<ThemeColors, ReturnType<typeof makeMt5Styles>>();
const cachedMt5LightStyles = new WeakMap<ThemeColors, ReturnType<typeof makeMt5Styles>>();

function getCachedMt5Styles(T: ThemeColors, isDark: boolean) {
  const cache = isDark ? cachedMt5DarkStyles : cachedMt5LightStyles;
  const hit = cache.get(T);
  if (hit) return hit;
  const created = makeMt5Styles(T, isDark);
  cache.set(T, created);
  return created;
}

function makeMt5Styles(T: ThemeColors, isDark: boolean) {
  const dividerColor = isDark ? 'rgba(255,255,255,0.18)' : T.borderMedium;
  const marginBarColor = isDark ? 'rgba(255,255,255,0.22)' : T.borderMedium;
  const bannerBg = isDark ? T.bgSecondary : '#E8EDF5';

  return StyleSheet.create({
    root: {
      width: '100%',
    },

    degradedNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: bannerBg,
    },
    degradedNoticeText: {
      flex: 1,
      minWidth: 0,
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    retryButton: {
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    retryButtonText: {
      color: T.trading.buy.primary,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },

    // --- Section Heading + Full-Width Hairline Divider (exact MT5 grammar) ---
    sectionHeaderWrap: {
      paddingTop: 18,
      paddingBottom: 6,
    },
    sectionHeaderText: {
      paddingHorizontal: 16,
      paddingBottom: 8,
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: 0.25,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    sectionDivider: {
      marginLeft: 16,
      height: StyleSheet.hairlineWidth,
      backgroundColor: dividerColor,
    },

    // --- Standard Key-Value Property Row (no row borders, flat MT5 spacing) ---
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 40,
      paddingLeft: 24,
      paddingRight: 16,
      paddingVertical: 9,
    },
    rowLabel: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.regular,
      flexShrink: 0,
      ...TEXT_METRICS,
    },
    rowValue: {
      flex: 1,
      minWidth: 0,
      textAlign: 'right',
      color: T.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
      ...TEXT_METRICS,
    },

    // --- Commissions Sub-Banner Strip ---
    commissionBanner: {
      width: '100%',
      backgroundColor: bannerBg,
      paddingHorizontal: 16,
      paddingVertical: 9,
      marginTop: 2,
      marginBottom: 4,
    },
    commissionBannerText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },

    // --- Margin Rate Toggle + Left-Bar Indented Order Rows ---
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 46,
      paddingLeft: 24,
      paddingRight: 14,
      paddingVertical: 6,
    },
    toggleLabel: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    marginIndentedGroup: {
      marginLeft: 24,
      marginTop: 4,
      marginBottom: 8,
      paddingLeft: 10,
      borderLeftWidth: 1.5,
      borderLeftColor: marginBarColor,
    },
    marginIndentedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 40,
      paddingRight: 16,
      paddingVertical: 9,
    },
  });
}

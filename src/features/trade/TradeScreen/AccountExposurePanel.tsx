import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getCachedInstrumentMeta } from '../../../api/instrumentMeta';
import type { PositionItem } from '../../../domain/tradingModels';
import { useTranslation } from '../../../i18n/useTranslation';
import { useMarketSymbols } from '../../../query/market';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, spacing } from '../../../ui/theme/index';
import { fmt } from '../../../utils/format';
import { calculateAccountExposure, type ExposureAssetRow } from '../exposure';

export type AccountExposurePanelProps = Readonly<{
  positions: readonly PositionItem[];
  account: unknown;
  cacheNamespace?: string;
  active: boolean;
  T: ThemeColors;
  isDark: boolean;
}>;

const formatNotionalCompact = (value: number): string => {
  if (!Number.isFinite(value)) return '0.00';
  return fmt.decimal(value);
};

export const AccountExposurePanel = React.memo(function AccountExposurePanel({
  positions,
  account,
  cacheNamespace,
  active,
  T,
  isDark,
}: AccountExposurePanelProps) {
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // Ensure the instrument catalog populates contract size & base currency metadata in memory.
  const { data: catalogSymbols } = useMarketSymbols(active);

  const summary = useMemo(() => {
    const contractSizesBySymbol = new Map<string, number>();
    const baseCurrenciesBySymbol = new Map<string, string>();

    for (const position of positions) {
      const symbolKey = String(position?.symbol ?? '').trim().toUpperCase();
      if (!symbolKey) continue;

      const meta = getCachedInstrumentMeta(position.symbol, cacheNamespace);
      const explicitContractSize = Number(position.contractSize ?? meta?.contractSize ?? 0);
      if (Number.isFinite(explicitContractSize) && explicitContractSize > 0) {
        contractSizesBySymbol.set(symbolKey, explicitContractSize);
      }

      const baseCurrency = meta?.baseCurrency?.trim().toUpperCase();
      if (baseCurrency) {
        baseCurrenciesBySymbol.set(symbolKey, baseCurrency);
      }
    }

    return calculateAccountExposure({
      positions,
      account,
      contractSizesBySymbol,
      baseCurrenciesBySymbol,
    });
  }, [account, cacheNamespace, catalogSymbols, positions]);

  const longPct = Math.max(0, Math.min(100, summary.longPercent));
  const shortPct = Math.max(0, Math.min(100, summary.shortPercent));

  if (summary.rows.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>{t('No active exposure')}</Text>
        <Text style={styles.emptySub}>
          {t('Open a position to inspect net currency and asset exposure.')}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.overviewCard}>
        <View style={styles.overviewTopRow}>
          <View style={styles.metricBlock}>
            <Text style={styles.metricLabel}>{t('Long Exposure')}</Text>
            <Text style={[styles.metricValue, { color: T.trading.buy.primary }]}>
              {longPct.toFixed(1)}% · {formatNotionalCompact(summary.longValue)}
            </Text>
          </View>
          <View style={[styles.metricBlock, styles.metricBlockRight]}>
            <Text style={styles.metricLabel}>{t('Short Exposure')}</Text>
            <Text style={[styles.metricValue, { color: T.trading.sell.primary }]}>
              {shortPct.toFixed(1)}% · {formatNotionalCompact(summary.shortValue)}
            </Text>
          </View>
        </View>

        <View style={styles.splitBarTrack}>
          {longPct > 0 ? (
            <View
              style={[
                styles.splitBarSegment,
                { width: `${longPct}%`, backgroundColor: T.trading.buy.primary },
              ]}
            />
          ) : null}
          {shortPct > 0 ? (
            <View
              style={[
                styles.splitBarSegment,
                { width: `${shortPct}%`, backgroundColor: T.trading.sell.primary },
              ]}
            />
          ) : null}
        </View>
      </View>

      <View style={styles.tableCard}>
        <View style={styles.tableHeader}>
          <Text style={[styles.headerCell, styles.assetCol]}>{t('Asset')}</Text>
          <Text style={[styles.headerCell, styles.volumeCol]}>{t('Net Volume')}</Text>
          <Text style={[styles.headerCell, styles.valueCol]}>{t('Exposure')}</Text>
        </View>
        {summary.rows.map((row: ExposureAssetRow) => {
          const sideColor = row.isCash
            ? T.textMuted
            : row.side === 'LONG'
              ? T.trading.buy.primary
              : row.side === 'SHORT'
                ? T.trading.sell.primary
                : T.textMuted;

          return (
            <View key={`${row.isCash ? 'cash' : 'asset'}:${row.asset}`} style={styles.tableRow}>
              <View style={styles.assetCol}>
                <View style={styles.assetTitleRow}>
                  <Text style={styles.assetCode}>{row.asset}</Text>
                  <View style={[styles.sidePill, { borderColor: sideColor }]}>
                    <Text style={[styles.sidePillText, { color: sideColor }]}>
                      {row.isCash ? t('CASH') : t(row.side)}
                    </Text>
                  </View>
                </View>
                <Text style={styles.subMeta}>
                  {row.netExposurePercent.toFixed(1)}% {t('of equity')}
                </Text>
              </View>

              <View style={styles.volumeCol}>
                <Text style={styles.primaryNum}>
                  {row.isCash ? '—' : `${row.volume >= 0 ? '' : '-'}${Math.abs(row.volume).toFixed(2)} ${t('lots')}`}
                </Text>
                <Text style={styles.subMeta}>
                  {row.isCash ? t('Available') : `${fmt.decimal(row.signedUnits)} ${row.asset}`}
                </Text>
              </View>

              <View style={styles.valueCol}>
                <Text style={[styles.primaryNum, styles.rightAlign]}>
                  {formatNotionalCompact(row.signedNotional)}
                </Text>
                <Text style={[styles.subMeta, styles.rightAlign]}>
                  {row.isCash ? t('Free basis') : `${t('Margin')} ${formatNotionalCompact(Math.abs(row.marginValue))}`}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
});

const makeStyles = (T: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.xl,
      gap: 12,
    },
    overviewCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : T.glass2,
      padding: 14,
      gap: 10,
    },
    overviewTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 12,
    },
    metricBlock: {
      flex: 1,
      gap: 2,
    },
    metricBlockRight: {
      alignItems: 'flex-end',
    },
    metricLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },
    metricValue: {
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    splitBarTrack: {
      height: 6,
      borderRadius: 3,
      overflow: 'hidden',
      flexDirection: 'row',
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    },
    splitBarSegment: {
      height: '100%',
    },
    tableCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : T.glass2,
      overflow: 'hidden',
    },
    tableHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: T.border,
    },
    headerCell: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },
    tableRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: T.border,
    },
    assetCol: { flex: 1.1 },
    volumeCol: { flex: 1 },
    valueCol: { flex: 1, alignItems: 'flex-end' },
    assetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    assetCode: { color: T.text, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.semibold },
    sidePill: {
      borderWidth: 1,
      borderRadius: 4,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    sidePillText: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold },
    primaryNum: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    subMeta: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    rightAlign: { textAlign: 'right' },
    emptyCard: {
      marginHorizontal: spacing.md,
      marginTop: spacing.md,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : T.glass2,
      padding: 24,
      alignItems: 'center',
      gap: 6,
    },
    emptyTitle: { color: T.text, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.semibold },
    emptySub: { color: T.textMuted, fontSize: FONT_SIZE.sm, textAlign: 'center', lineHeight: 18 },
  });

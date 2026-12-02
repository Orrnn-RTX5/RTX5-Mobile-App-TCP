import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import {
  DEPTH_UNAVAILABLE_501_MESSAGE,
  subscribeOrderBookDepth,
  type OrderBookSnapshot,
} from '../../api/depth';
import { useTranslation } from '../../i18n/useTranslation';
import { FONT_SIZE, FONT_WEIGHT, spacing } from '../../ui/theme/index';
import type { ThemeColors } from '../../ui/theme/useTheme';

interface DepthOfMarketPanelProps {
  symbol: string;
  active: boolean;
  T: ThemeColors;
  isDark: boolean;
  levels?: number;
}

const MAX_DISPLAY_LEVELS = 8;

const formatDepthSize = (size: number, raw: string): string => {
  if (raw && !raw.includes('e') && !raw.includes('E')) return raw;
  if (size >= 1_000_000) return `${(size / 1_000_000).toFixed(2)}M`;
  if (size >= 1_000) return `${(size / 1_000).toFixed(1)}K`;
  return size >= 1 ? size.toFixed(2) : size.toFixed(4);
};

export function DepthOfMarketPanel({
  symbol,
  active,
  T,
  isDark,
  levels = MAX_DISPLAY_LEVELS,
}: DepthOfMarketPanelProps) {
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const [book, setBook] = useState<OrderBookSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !symbol) {
      return undefined;
    }

    setLoading(true);
    setUnavailableMessage(null);
    setBook(null);

    const unsubscribe = subscribeOrderBookDepth(symbol, {
      levels,
      platformOs: Platform.OS,
      onSnapshot: (snapshot) => {
        setBook(snapshot);
        setUnavailableMessage(null);
        setLoading(false);
      },
      onUnavailable: (message) => {
        setBook(null);
        setUnavailableMessage(message || DEPTH_UNAVAILABLE_501_MESSAGE);
        setLoading(false);
      },
    });

    return unsubscribe;
  }, [active, levels, symbol]);

  const rows = useMemo(() => {
    if (!book) return [];
    const count = Math.max(book.bids.length, book.asks.length);
    let maxSize = 0;
    for (const b of book.bids) maxSize = Math.max(maxSize, b.size);
    for (const a of book.asks) maxSize = Math.max(maxSize, a.size);

    return Array.from({ length: count }, (_, idx) => {
      const bid = book.bids[idx] ?? null;
      const ask = book.asks[idx] ?? null;
      return {
        idx,
        bid,
        ask,
        bidPct: bid && maxSize > 0 ? Math.min(100, Math.round((bid.size / maxSize) * 100)) : 0,
        askPct: ask && maxSize > 0 ? Math.min(100, Math.round((ask.size / maxSize) * 100)) : 0,
      };
    });
  }, [book]);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.cardHeader}>{t('Depth of Market (L2)')}</Text>
        {book ? (
          <View style={styles.metaPill}>
            <Text style={styles.metaPillText}>
              {book.spread ? `${t('Spread')} ${book.spread} · ` : ''}{book.source.toUpperCase()}
            </Text>
          </View>
        ) : null}
      </View>

      {loading && !book && !unavailableMessage ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t('Loading market depth…')}</Text>
        </View>
      ) : unavailableMessage && !book ? (
        <View style={styles.emptyBox}>
          <Ionicons name="layers-outline" size={20} color={T.textMuted} />
          <Text style={styles.emptyText}>{unavailableMessage}</Text>
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons name="layers-outline" size={20} color={T.textMuted} />
          <Text style={styles.emptyText}>{DEPTH_UNAVAILABLE_501_MESSAGE}</Text>
        </View>
      ) : (
        <View style={styles.ladder}>
          <View style={styles.columnHeaderRow}>
            <Text style={[styles.columnHeader, styles.leftAlign]}>{t('Bid Size')}</Text>
            <Text style={[styles.columnHeader, styles.rightAlign]}>{t('Bid')}</Text>
            <View style={styles.centerGap} />
            <Text style={[styles.columnHeader, styles.leftAlign]}>{t('Ask')}</Text>
            <Text style={[styles.columnHeader, styles.rightAlign]}>{t('Ask Size')}</Text>
          </View>

          {rows.map(({ idx, bid, ask, bidPct, askPct }) => (
            <View key={idx} style={[styles.levelRow, idx !== 0 && styles.rowDivider]}>
              <View style={styles.sideCell}>
                {bid ? (
                  <View style={[styles.bidBar, { width: `${Math.max(4, bidPct)}%` }]} />
                ) : null}
                <Text style={[styles.sizeText, styles.leftAlign]} numberOfLines={1}>
                  {bid ? formatDepthSize(bid.size, bid.sizeText) : '—'}
                </Text>
                <Text style={[styles.bidPriceText, styles.rightAlign]} numberOfLines={1}>
                  {bid ? bid.priceText : '—'}
                </Text>
              </View>

              <View style={styles.centerGap} />

              <View style={styles.sideCell}>
                {ask ? (
                  <View style={[styles.askBar, { width: `${Math.max(4, askPct)}%` }]} />
                ) : null}
                <Text style={[styles.askPriceText, styles.leftAlign]} numberOfLines={1}>
                  {ask ? ask.priceText : '—'}
                </Text>
                <Text style={[styles.sizeText, styles.rightAlign]} numberOfLines={1}>
                  {ask ? formatDepthSize(ask.size, ask.sizeText) : '—'}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    card: {
      marginHorizontal: spacing.md,
      marginBottom: spacing.md,
      padding: spacing.md,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: T.glass2,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    cardHeader: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.9,
      textTransform: 'uppercase',
    },
    metaPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
    },
    metaPillText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
    emptyBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 18,
      gap: 6,
    },
    emptyText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.md,
      textAlign: 'center',
    },
    ladder: {
      gap: 2,
    },
    columnHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingBottom: 6,
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },
    columnHeader: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    levelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? 'rgba(255,255,255,0.05)' : T.borderSubtle,
    },
    sideCell: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      position: 'relative',
      overflow: 'hidden',
      paddingHorizontal: 4,
      paddingVertical: 2,
      borderRadius: 4,
    },
    centerGap: {
      width: 10,
    },
    bidBar: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: 0,
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.14)' : 'rgba(59, 130, 246, 0.1)',
      borderRadius: 3,
    },
    askBar: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : 'rgba(239, 68, 68, 0.1)',
      borderRadius: 3,
    },
    bidPriceText: {
      flex: 1,
      color: T.trading.buy.primary,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },
    askPriceText: {
      flex: 1,
      color: T.trading.sell.primary,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },
    sizeText: {
      flex: 1,
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontVariant: ['tabular-nums'],
    },
    leftAlign: {
      textAlign: 'left',
    },
    rightAlign: {
      textAlign: 'right',
    },
  });
}

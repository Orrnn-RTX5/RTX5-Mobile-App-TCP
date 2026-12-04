import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { NewsPalette } from '../newsTheme';

export interface NewsSummaryBarProps {
  palette: NewsPalette;
  scopeLabel: string;
  categoryLabel: string;
  unreadCount: number;
  importantCount: number;
  bottomInset?: number;
  isTablet?: boolean;
}

/**
 * Minimal, razor-clean editorial bottom status strip surfacing active scope,
 * category, unread count, and important count without visual bulk.
 */
export const NewsSummaryBar: React.FC<NewsSummaryBarProps> = memo(function NewsSummaryBar({
  palette,
  scopeLabel,
  categoryLabel,
  unreadCount,
  importantCount,
  bottomInset = 0,
  isTablet = false,
}) {
  return (
    <View
      accessibilityRole="summary"
      accessibilityLabel="News summary"
      style={[
        styles.barRoot,
        {
          backgroundColor: isTablet ? palette.bgSummaryBar : palette.surfaceFooter,
          borderTopColor: isTablet ? palette.borderPrimary : palette.borderDivider,
          paddingBottom: Math.max(bottomInset, 8),
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.scopeSummaryText,
          {
            color: isTablet ? palette.textSummary : palette.textSecondary,
            fontWeight: isTablet ? palette.summaryFontWeight : '500',
          },
        ]}
      >
        {scopeLabel} · {categoryLabel}
      </Text>

      <View style={styles.countersGroup}>
        <View style={styles.counterItem}>
          <View
            accessible={false}
            style={[
              styles.unreadDot,
              {
                backgroundColor:
                  unreadCount > 0 ? palette.accentBrand : palette.textMuted,
              },
            ]}
          />
          <Text
            style={[
              styles.counterText,
              {
                color: unreadCount > 0 ? palette.textHeadline : palette.textMuted,
              },
            ]}
          >
            {unreadCount} unread
          </Text>
        </View>

        <Text style={[styles.sepDot, { color: palette.textMuted }]}>·</Text>

        <View style={styles.counterItem}>
          <Ionicons
            name="star"
            size={11}
            color={importantCount > 0 ? palette.importantAccent : palette.textMuted}
          />
          <Text
            style={[
              styles.counterText,
              {
                color: importantCount > 0 ? palette.textHeadline : palette.textMuted,
              },
            ]}
          >
            {importantCount} key
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  barRoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 8,
    minHeight: 34,
    gap: 12,
    flexShrink: 0,
  },
  scopeSummaryText: {
    fontSize: 12,
    flex: 1,
    minWidth: 0,
  },
  countersGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  counterItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  counterText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sepDot: {
    fontSize: 12,
  },
});

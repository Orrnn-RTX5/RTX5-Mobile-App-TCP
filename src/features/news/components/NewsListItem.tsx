import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import {
  FONT_FAMILY,
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../../ui/theme/typography';
import {
  getNewsCategoryTone,
  type NewsPalette,
} from '../newsTheme';
import type { NewsChartSeries } from '../newsMarketChart';
import { formatNewsText } from '../newsTextFormatter';
import type { NewsItem } from '../types';
import {
  capitalizeNewsLabel,
  estimateNewsReadMinutes,
  formatNewsTime,
  formatRelativeNewsTime,
  resolveNewsSourceLabel,
} from '../useNewsFeed';
import { NewsEditorialArtwork } from './NewsEditorialArtwork';

export interface NewsListItemProps {
  item: NewsItem;
  index: number;
  isTablet: boolean;
  isUnread: boolean;
  isSelected: boolean;
  palette: NewsPalette;
  chartSeries?: NewsChartSeries | null;
  onPress: (item: NewsItem) => void;
}

export const NewsListItem: React.FC<NewsListItemProps> = memo(function NewsListItem({
  item,
  index,
  isTablet,
  isUnread,
  isSelected,
  palette,
  chartSeries = null,
  onPress,
}) {
  const isImportant = item.priority >= 1;
  const isEvenRow = index % 2 === 1;
  const cleanTitle = formatNewsText(item.title, { singleLine: true });
  const cleanExcerpt = item.body ? formatNewsText(item.body, { singleLine: true }) : '';
  const showExcerpt =
    cleanExcerpt.length > 0 &&
    cleanExcerpt.toLowerCase() !== cleanTitle.toLowerCase();
  const formattedTime = formatNewsTime(item.publishedAt);
  const relativeTime = formatRelativeNewsTime(item.publishedAt);
  const readMinutes = estimateNewsReadMinutes(item.body || item.title);
  const categoryLabel = capitalizeNewsLabel(item.category);
  const categoryTone = getNewsCategoryTone(item.category, palette.isDark);
  const sourceLabel = resolveNewsSourceLabel(item.source, item.url);
  const hasRealChart = Boolean(chartSeries && chartSeries.candles.length >= 2);

  // Tablet / Landscape split-pane institutional dense grid
  if (isTablet) {
    const restingBg = isSelected
      ? palette.selectedRowBg
      : isEvenRow
        ? palette.bgRowEven
        : palette.bgRowOdd;
    const titleColor = isSelected ? palette.selectedRowText : palette.textHeadline;
    const metaColor = isSelected ? palette.selectedRowText : palette.textSecondary;
    const starColor = isSelected ? palette.importantIconSelected : palette.importantAccent;
    const dividerColor = isSelected ? palette.selectedRowBorder : palette.borderDivider;

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`${isImportant ? 'Important. ' : ''}${cleanTitle}`}
        latencyLabel="news.row.open"
        onPress={() => onPress(item)}
        style={({ pressed }) => [
          styles.tabletRow,
          {
            backgroundColor: pressed && !isSelected ? palette.surfaceCardPressed : restingBg,
            borderBottomColor: dividerColor,
          },
        ]}
      >
        <View style={[styles.tabletSubjectCell, { borderRightColor: dividerColor }]}>
          {isUnread && !isSelected ? (
            <View style={[styles.tabletUnreadDot, { backgroundColor: palette.accentBrand }]} />
          ) : null}
          {isImportant ? (
            <Ionicons
              name="star"
              size={12}
              color={starColor}
              accessibilityLabel="Important"
              style={styles.starIcon}
            />
          ) : null}
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
              style={[
                styles.tabletCellText,
                {
                  color: titleColor,
                  fontWeight: isUnread ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.regular,
                },
              ]}
          >
            {cleanTitle}
          </Text>
        </View>

        <View style={[styles.tabletSourceCell, { borderRightColor: dividerColor }]}>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.tabletMetaText,
              {
                color: titleColor,
                fontWeight: isUnread ? FONT_WEIGHT.medium : FONT_WEIGHT.regular,
              },
            ]}
          >
            {sourceLabel}
          </Text>
        </View>

        <View style={[styles.tabletCategoryCell, { borderRightColor: dividerColor }]}>
          {categoryLabel ? (
            <View
              style={[
                styles.tabletCategoryPill,
                {
                  backgroundColor: isSelected ? 'rgba(255,255,255,0.18)' : categoryTone.bg,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[
                  styles.tabletCategoryText,
                  { color: isSelected ? '#ffffff' : categoryTone.fg },
                ]}
              >
                {categoryLabel}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.tabletTimeCell}>
          <Text
            numberOfLines={1}
            style={[
              styles.timeText,
              {
                color: metaColor,
                fontWeight: isUnread ? FONT_WEIGHT.medium : FONT_WEIGHT.regular,
              },
            ]}
          >
            {formattedTime}
          </Text>
        </View>
      </Pressable>
    );
  }

  const metaParts: string[] = [];
  if (relativeTime) metaParts.push(relativeTime);
  if (categoryLabel) metaParts.push(categoryLabel);
  if (item.currency) metaParts.push(item.currency);
  const metaLine = metaParts.join(' · ');

  // Phone Story #1: Authentic Google News Full-Width Hero Lead Story
  if (index === 0) {
    return (
      <View style={{ backgroundColor: palette.surfaceCanvas }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: isSelected }}
          accessibilityLabel={`${isImportant ? 'Important. ' : ''}${cleanTitle}`}
          latencyLabel="news.row.open"
          onPress={() => onPress(item)}
          style={({ pressed }) => [
            styles.heroCard,
            {
              backgroundColor: pressed
                ? palette.surfaceCardPressed
                : isSelected
                  ? palette.surfaceCardSelected
                  : palette.surfaceCanvas,
            },
          ]}
        >
          <NewsEditorialArtwork
            itemId={item.id}
            series={chartSeries}
            categoryLabel={categoryLabel}
            isImportant={isImportant}
            isDark={palette.isDark}
            variant="hero"
          />

          {/* Clean Publisher Masthead (no monogram badge) */}
          {sourceLabel || isUnread ? (
            <View
              style={[
                styles.heroPublisherRow,
                !hasRealChart && styles.heroPublisherRowCompact,
              ]}
            >
              {sourceLabel ? (
                <Text
                  numberOfLines={1}
                  style={[styles.heroPublisherName, { color: palette.textSecondary }]}
                >
                  {sourceLabel}
                </Text>
              ) : null}
              {isUnread ? (
                <View
                  accessible={false}
                  style={[styles.unreadDotInline, { backgroundColor: palette.accentBrand }]}
                />
              ) : null}
            </View>
          ) : null}

          {/* Institutional Lead Headline */}
          <Text
            numberOfLines={3}
            ellipsizeMode="tail"
            style={[
              styles.heroHeadline,
              {
                color: isUnread ? palette.textHeadline : palette.textHeadlineRead,
                fontWeight: isUnread ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
              },
            ]}
          >
            {cleanTitle}
          </Text>

          {/* Clean Editorial Deck Excerpt */}
          {showExcerpt ? (
            <Text
              numberOfLines={2}
              ellipsizeMode="tail"
              style={[styles.heroExcerpt, { color: palette.textExcerpt }]}
            >
              {cleanExcerpt}
            </Text>
          ) : null}

          {/* Clean Google News Bottom Meta Row */}
          <View style={styles.metaFooterRow}>
            <View style={styles.metaLeftGroup}>
              {metaLine ? (
                <Text
                  numberOfLines={1}
                  style={[styles.metaFooterText, { color: palette.textMuted }]}
                >
                  {metaLine}
                </Text>
              ) : null}
              {isImportant ? (
                <View style={styles.keyInlineTag}>
                  <Ionicons
                    name="star"
                    size={11}
                    color={palette.importantAccent}
                    accessibilityLabel="Important"
                  />
                  <Text
                    style={[styles.keyInlineText, { color: palette.importantAccent }]}
                  >
                    Important
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={[styles.readMinutesText, { color: palette.textMuted }]}>
              {readMinutes} min
            </Text>
          </View>
        </Pressable>

        <View
          accessible={false}
          style={[styles.insetDivider, { backgroundColor: palette.borderDivider }]}
        />
      </View>
    );
  }

  // Phone Stories #2..N: Iconic Google News Asymmetric 2-Column Editorial Feed Row
  return (
    <View style={{ backgroundColor: palette.surfaceCanvas }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`${isImportant ? 'Important. ' : ''}${cleanTitle}`}
        latencyLabel="news.row.open"
        onPress={() => onPress(item)}
        style={({ pressed }) => [
          styles.feedRow,
          {
            backgroundColor: pressed
              ? palette.surfaceCardPressed
              : isSelected
                ? palette.surfaceCardSelected
                : palette.surfaceCanvas,
          },
        ]}
      >
        <View style={styles.feedTopSplit}>
          {/* Left Column: Clean Publisher Masthead + Crisp Headline */}
          <View style={styles.feedTextCol}>
            {sourceLabel || isUnread ? (
              <View style={styles.publisherRow}>
                {sourceLabel ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.publisherName, { color: palette.textSecondary }]}
                  >
                    {sourceLabel}
                  </Text>
                ) : null}
                {isUnread ? (
                  <View
                    accessible={false}
                    style={[styles.unreadDotInline, { backgroundColor: palette.accentBrand }]}
                  />
                ) : null}
              </View>
            ) : null}

            <Text
              numberOfLines={3}
              ellipsizeMode="tail"
              style={[
                styles.feedHeadline,
                {
                  color: isUnread ? palette.textHeadline : palette.textHeadlineRead,
                  fontWeight: isUnread ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.regular,
                },
              ]}
            >
              {cleanTitle}
            </Text>
          </View>

          {/* Right Column: Live Broker OHLCV Micro-Chart (rendered only when real candles exist) */}
          <NewsEditorialArtwork
            itemId={item.id}
            series={chartSeries}
            categoryLabel={categoryLabel}
            isImportant={isImportant}
            isDark={palette.isDark}
            variant="thumb"
          />
        </View>

        {/* Bottom Meta Row spanning full width beneath text + thumbnail */}
        <View style={styles.metaFooterRow}>
          <View style={styles.metaLeftGroup}>
            {metaLine ? (
              <Text
                numberOfLines={1}
                style={[styles.metaFooterText, { color: palette.textMuted }]}
              >
                {metaLine}
              </Text>
            ) : null}
            {isImportant ? (
              <View style={styles.keyInlineTag}>
                <Ionicons
                  name="star"
                  size={10.5}
                  color={palette.importantAccent}
                  accessibilityLabel="Important"
                />
                <Text
                  style={[styles.keyInlineText, { color: palette.importantAccent }]}
                >
                  Key
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={[styles.readMinutesText, { color: palette.textMuted }]}>
            {readMinutes} min
          </Text>
        </View>
      </Pressable>

      <View
        accessible={false}
        style={[styles.insetDivider, { backgroundColor: palette.borderDivider }]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // Tablet dense institutional grid styles
  tabletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabletSubjectCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
    minWidth: 0,
  },
  tabletUnreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 7,
    flexShrink: 0,
  },
  tabletSourceCell: {
    width: 124,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tabletCategoryCell: {
    width: 96,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRightWidth: StyleSheet.hairlineWidth,
    alignItems: 'flex-start',
  },
  tabletCategoryPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  tabletCategoryText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  tabletTimeCell: {
    width: 148,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tabletCellText: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    flex: 1,
    ...TEXT_METRICS,
  },
  tabletMetaText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    ...TEXT_METRICS,
  },
  starIcon: {
    marginRight: 6,
    flexShrink: 0,
  },
  timeText: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontVariant: TABULAR_NUMS,
    flexShrink: 0,
    ...TEXT_METRICS,
  },

  // Phone Hero Lead Story (#1)
  heroCard: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
  },
  heroPublisherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  heroPublisherRowCompact: {
    marginTop: 4,
  },
  heroPublisherName: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.1,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  heroHeadline: {
    fontSize: FONT_SIZE.title,
    lineHeight: LINE_HEIGHT.title,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    marginTop: 6,
    ...TEXT_METRICS,
  },
  heroExcerpt: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 6,
    ...TEXT_METRICS,
  },

  // Phone Asymmetric Story Row (#2..N)
  feedRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  feedTopSplit: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  feedTextCol: {
    flex: 1,
    minWidth: 0,
  },
  publisherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  publisherName: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  unreadDotInline: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  feedHeadline: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    letterSpacing: LETTER_SPACING.subtle,
    ...TEXT_METRICS,
  },

  // Shared Bottom Meta Row & Hairline Divider
  metaFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    gap: 8,
  },
  metaLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  metaFooterText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  keyInlineTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  keyInlineText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  readMinutesText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    flexShrink: 0,
    ...TEXT_METRICS,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },
});

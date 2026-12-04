import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import {
  getNewsCategoryTone,
  getNewsSourceTone,
  type NewsPalette,
} from '../newsTheme';
import { formatNewsText } from '../newsTextFormatter';
import type { NewsItem } from '../types';
import {
  capitalizeNewsLabel,
  estimateNewsReadMinutes,
  formatNewsTime,
  formatRelativeNewsTime,
  getNewsSourceMonogram,
} from '../useNewsFeed';
import { NewsEditorialArtwork } from './NewsEditorialArtwork';

export interface NewsListItemProps {
  item: NewsItem;
  index: number;
  isTablet: boolean;
  isUnread: boolean;
  isSelected: boolean;
  palette: NewsPalette;
  onPress: (item: NewsItem) => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const NewsListItem: React.FC<NewsListItemProps> = memo(function NewsListItem({
  item,
  index,
  isTablet,
  isUnread,
  isSelected,
  palette,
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
  const sourceLabel = item.source || 'Market Wire';
  const sourceMonogram = getNewsSourceMonogram(sourceLabel);
  const sourceTone = getNewsSourceTone(sourceLabel, palette.isDark);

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
                fontWeight: isUnread ? '600' : '400',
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
                fontWeight: isUnread ? '600' : '400',
              },
            ]}
          >
            {sourceLabel}
          </Text>
        </View>

        <View style={[styles.tabletCategoryCell, { borderRightColor: dividerColor }]}>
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
              {categoryLabel || 'General'}
            </Text>
          </View>
        </View>

        <View style={styles.tabletTimeCell}>
          <Text
            numberOfLines={1}
            style={[
              styles.timeText,
              {
                color: metaColor,
                fontWeight: isUnread ? '600' : '400',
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
            category={item.category}
            currency={item.currency}
            source={sourceLabel}
            isImportant={isImportant}
            isDark={palette.isDark}
            variant="hero"
          />

          {/* Publisher Masthead (Google News exact placement directly beneath lead artwork) */}
          <View style={styles.heroPublisherRow}>
            <View
              accessible={false}
              style={[styles.publisherFavicon, { backgroundColor: sourceTone.bg }]}
            >
              <Text style={[styles.publisherFaviconText, { color: sourceTone.fg }]}>
                {sourceMonogram}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              style={[styles.heroPublisherName, { color: palette.textHeadline }]}
            >
              {sourceLabel}
            </Text>
            {isUnread ? (
              <View
                accessible={false}
                style={[styles.unreadDotInline, { backgroundColor: palette.accentBrand }]}
              />
            ) : null}
          </View>

          {/* Bold Google News Lead Headline */}
          <Text
            numberOfLines={3}
            ellipsizeMode="tail"
            style={[
              styles.heroHeadline,
              {
                color: isUnread ? palette.textHeadline : palette.textHeadlineRead,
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
          {/* Left Column: Publisher Masthead + Crisp Headline */}
          <View style={styles.feedTextCol}>
            <View style={styles.publisherRow}>
              <View
                accessible={false}
                style={[styles.publisherFaviconSm, { backgroundColor: sourceTone.bg }]}
              >
                <Text style={[styles.publisherFaviconTextSm, { color: sourceTone.fg }]}>
                  {sourceMonogram}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                style={[styles.publisherName, { color: palette.textSecondary }]}
              >
                {sourceLabel}
              </Text>
              {isUnread ? (
                <View
                  accessible={false}
                  style={[styles.unreadDotInline, { backgroundColor: palette.accentBrand }]}
                />
              ) : null}
            </View>

            <Text
              numberOfLines={3}
              ellipsizeMode="tail"
              style={[
                styles.feedHeadline,
                {
                  color: isUnread ? palette.textHeadline : palette.textHeadlineRead,
                  fontWeight: isUnread ? '600' : '400',
                },
              ]}
            >
              {cleanTitle}
            </Text>
          </View>

          {/* Right Column: Google News Signature 82x82 Rounded Square Thumbnail */}
          <NewsEditorialArtwork
            itemId={item.id}
            category={item.category}
            currency={item.currency}
            source={sourceLabel}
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
    fontSize: 11,
    fontWeight: '600',
  },
  tabletTimeCell: {
    width: 148,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tabletCellText: {
    fontSize: 12.5,
    flex: 1,
  },
  tabletMetaText: {
    fontSize: 12,
  },
  starIcon: {
    marginRight: 6,
    flexShrink: 0,
  },
  timeText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },

  // Google News Phone Hero Lead Story (#1)
  heroCard: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
  },
  heroPublisherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  publisherFavicon: {
    width: 20,
    height: 20,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  publisherFaviconText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  heroPublisherName: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  heroHeadline: {
    fontSize: 19.5,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: -0.35,
    marginTop: 6,
  },
  heroExcerpt: {
    fontSize: 13.5,
    lineHeight: 19.5,
    marginTop: 6,
  },

  // Google News Phone Asymmetric Story Row (#2..N)
  feedRow: {
    paddingHorizontal: 16,
    paddingVertical: 15,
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
    marginBottom: 5,
  },
  publisherFaviconSm: {
    width: 18,
    height: 18,
    borderRadius: 4.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  publisherFaviconTextSm: {
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.15,
  },
  publisherName: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  unreadDotInline: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  feedHeadline: {
    fontSize: 15.5,
    lineHeight: 21.5,
    letterSpacing: -0.2,
  },

  // Shared Google News Bottom Meta Row & Hairline Divider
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
    fontSize: 12,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  keyInlineTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  keyInlineText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  readMinutesText: {
    fontSize: 11.5,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },
});

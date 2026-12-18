import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useCallback, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import {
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
import type { NewsItem } from '../types';
import {
  capitalizeNewsLabel,
  estimateNewsReadMinutes,
  formatNewsTime,
  formatRelativeNewsTime,
  resolveNewsSourceLabel,
} from '../useNewsFeed';
import { NewsEditorialArtwork } from './NewsEditorialArtwork';

export interface NewsArticleReaderProps {
  item: NewsItem | null;
  title: string;
  body: string;
  palette: NewsPalette;
  mode: 'docked' | 'modal';
  bottomInset?: number;
  chartSeries?: NewsChartSeries | null;
  onClose: () => void;
}

const FONT_SIZE_STEPS = [FONT_SIZE.lg, FONT_SIZE.titleSm, FONT_SIZE.heading] as const;

/**
 * Google News–inspired distraction-free plain-text in-app article reader.
 *
 * SECURITY INVARIANT:
 * - Never renders an embedded browser, HTML parser, or clickable external URL.
 * - Never opens external article links.
 * - Renders strictly inert selectable plain text (`<Text selectable>`).
 */
export const NewsArticleReader: React.FC<NewsArticleReaderProps> = memo(
  function NewsArticleReader({
    item,
    title,
    body,
    palette,
    mode,
    bottomInset = 0,
    chartSeries = null,
    onClose,
  }) {
    const [fontStepIdx, setFontStepIdx] = useState(1);
    const insets = useSafeAreaInsets();

    const cycleFontSize = useCallback(() => {
      setFontStepIdx((idx) => (idx + 1) % FONT_SIZE_STEPS.length);
    }, []);

    if (!item) return null;

    const effectiveBottomInset = Math.max(bottomInset, insets.bottom);

    const bodyFontSize = FONT_SIZE_STEPS[fontStepIdx];
    const bodyLineHeight = Math.round(bodyFontSize * 1.68);
    const categoryLabel = capitalizeNewsLabel(item.category);
    const categoryTone = getNewsCategoryTone(item.category, palette.isDark);
    const sourceLabel = resolveNewsSourceLabel(item.source, item.url);
    const exactTime = formatNewsTime(item.publishedAt);
    const relativeTime = formatRelativeNewsTime(item.publishedAt);
    const readMinutes = estimateNewsReadMinutes(body || title);

    const isIosPageSheet = mode === 'modal' && Platform.OS === 'ios';

    const readerInner = (
      <View
        style={[
          mode === 'docked'
            ? styles.dockedRoot
            : isIosPageSheet
              ? styles.iosPageSheetCard
              : styles.modalSheetCard,
          {
            backgroundColor: palette.surfaceReader,
            borderColor: palette.borderDivider,
          },
        ]}
      >
        {mode === 'modal' && !isIosPageSheet ? (
          <View style={styles.dragHandleWrap}>
            <View
              style={[
                styles.dragHandle,
                { backgroundColor: palette.borderCard },
              ]}
            />
          </View>
        ) : null}

        {/* Clean Top Reader Bar (no monogram badge) */}
        <View
          style={[
            styles.topChromeBar,
            {
              borderBottomColor: palette.borderDivider,
              paddingLeft: 18 + (mode === 'modal' ? insets.left : 0),
              paddingRight: 18 + insets.right,
            },
          ]}
        >
          <View style={styles.publisherRow}>
            <View style={styles.publisherTextCol}>
              {sourceLabel ? (
                <Text
                  numberOfLines={1}
                  style={[styles.publisherName, { color: palette.textHeadline }]}
                >
                  {sourceLabel}
                </Text>
              ) : null}
              <Text
                numberOfLines={1}
                style={[styles.publisherSub, { color: palette.textMuted }]}
              >
                {relativeTime ? `${relativeTime} · ${readMinutes} min read` : `${readMinutes} min read`}
              </Text>
            </View>
          </View>

          <View style={styles.topChromeActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Adjust reading text size"
              latencyLabel="news.reader.fontSize"
              hitSlop={8}
              onPress={cycleFontSize}
              style={[
                styles.textSizeBtn,
                { backgroundColor: palette.surfaceChipIdle },
              ]}
            >
              <Text style={[styles.textSizeBtnLabel, { color: palette.textHeadline }]}>
                Aa
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              latencyLabel="news.reader.close"
              hitSlop={10}
              onPress={onClose}
              style={[
                styles.closeBtn,
                { backgroundColor: palette.surfaceChipIdle },
              ]}
            >
              <Ionicons name="close" size={18} color={palette.textSecondary} />
            </Pressable>
          </View>
        </View>

        {/* Scrollable Editorial Article Content */}
        <ScrollView
          style={styles.bodyScroll}
          contentContainerStyle={[
            styles.bodyContent,
            {
              paddingBottom: Math.max(32, effectiveBottomInset + 16),
              paddingLeft: 20 + (mode === 'modal' ? insets.left : 0),
              paddingRight: 20 + insets.right,
            },
          ]}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          showsVerticalScrollIndicator
        >
          <NewsEditorialArtwork
            itemId={item.id}
            series={chartSeries}
            categoryLabel={categoryLabel}
            isImportant={item.priority >= 1}
            isDark={palette.isDark}
            variant="reader"
          />

          {/* Compact Topic / Currency / Important Line */}
          <View style={styles.tagStrip}>
            {categoryLabel ? (
              <View
                style={[styles.badgePill, { backgroundColor: categoryTone.bg }]}
              >
                <Text style={[styles.badgePillText, { color: categoryTone.fg }]}>
                  {categoryLabel}
                </Text>
              </View>
            ) : null}

            {item.currency ? (
              <View
                style={[styles.badgePill, { backgroundColor: palette.surfaceChipIdle }]}
              >
                <Text style={[styles.currencyPillText, { color: palette.textHeadline }]}>
                  {item.currency}
                </Text>
              </View>
            ) : null}

            {item.priority >= 1 ? (
              <View
                style={[styles.badgePill, { backgroundColor: palette.importantBg }]}
              >
                <Ionicons
                  name="star"
                  size={11}
                  color={palette.importantAccent}
                  accessibilityLabel="Important"
                />
                <Text style={[styles.badgePillText, { color: palette.importantAccent }]}>
                  Important
                </Text>
              </View>
            ) : null}
          </View>

          {/* Stately Editorial Headline */}
          <Text
            selectable
            style={[styles.titleText, { color: palette.textHeadline }]}
          >
            {title}
          </Text>

          {/* Exact Publish Timestamp Byline */}
          {exactTime ? (
            <View style={[styles.timestampBar, { borderBottomColor: palette.borderDivider }]}>
              <Text selectable style={[styles.metaText, { color: palette.textMuted }]}>
                Published {exactTime}
              </Text>
            </View>
          ) : (
            <View style={[styles.dividerOnly, { borderBottomColor: palette.borderDivider }]} />
          )}

          {/* Pure Inert Selectable Plain-Text Article Body */}
          {body ? (
            <Text
              selectable
              testID="news-article-body"
              style={[
                styles.bodyText,
                {
                  color: palette.textHeadline,
                  fontSize: bodyFontSize,
                  lineHeight: bodyLineHeight,
                },
              ]}
            >
              {body}
            </Text>
          ) : (
            <Text
              selectable
              testID="news-article-body"
              style={[styles.emptyBodyText, { color: palette.textMuted }]}
            >
              No additional article details provided.
            </Text>
          )}

          {/* Subtle Editorial Wire Attribution */}
          <View style={[styles.wireFooterRow, { borderTopColor: palette.borderDivider }]}>
            <Ionicons
              name="shield-checkmark-outline"
              size={14}
              color={palette.accentBrand}
            />
            <Text style={[styles.wireFooterText, { color: palette.textMuted }]}>
              {sourceLabel
                ? `In-app plain-text briefing · ${sourceLabel}`
                : 'In-app plain-text briefing'}
            </Text>
          </View>
        </ScrollView>
      </View>
    );

    if (mode === 'docked') {
      return readerInner;
    }

    if (isIosPageSheet) {
      return (
        <Modal
          visible
          presentationStyle="pageSheet"
          animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
          allowSwipeDismissal
          backdropColor={palette.surfaceReader}
          supportedOrientations={OVERLAY_MODAL_PROPS.supportedOrientations}
          onRequestClose={onClose}
        >
          {readerInner}
        </Modal>
      );
    }

    return (
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible
        transparent
        animationType="fade"
        onRequestClose={onClose}
      >
        <View style={[styles.modalBackdropWrap, { paddingTop: insets.top }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close article"
            style={styles.modalBackdrop}
            onPress={onClose}
          />
          {readerInner}
        </View>
      </Modal>
    );
  },
);

const styles = StyleSheet.create({
  dockedRoot: {
    width: '44%',
    minWidth: 280,
    maxWidth: 480,
    borderLeftWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  modalBackdropWrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
  },
  iosPageSheetCard: {
    flex: 1,
    overflow: 'hidden',
  },
  modalSheetCard: {
    height: '90%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  dragHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 2,
  },
  dragHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  topChromeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  publisherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  publisherTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  publisherName: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  publisherSub: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  topChromeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  textSizeBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textSizeBtnLabel: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  tagStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    gap: 4,
  },
  badgePillText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  currencyPillText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.caps,
    ...TEXT_METRICS,
  },
  titleText: {
    fontSize: FONT_SIZE.heading,
    lineHeight: LINE_HEIGHT.heading,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.heading,
    marginBottom: 10,
    ...TEXT_METRICS,
  },
  timestampBar: {
    paddingBottom: 14,
    marginBottom: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dividerOnly: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: 18,
  },
  metaText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  bodyText: {
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: 0.05,
    ...TEXT_METRICS,
  },
  emptyBodyText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontStyle: 'italic',
    ...TEXT_METRICS,
  },
  wireFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 26,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  wireFooterText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    flex: 1,
    ...TEXT_METRICS,
  },
});

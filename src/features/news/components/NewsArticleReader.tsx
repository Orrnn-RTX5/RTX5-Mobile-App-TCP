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
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import {
  getNewsCategoryTone,
  getNewsSourceTone,
  type NewsPalette,
} from '../newsTheme';
import type { NewsItem } from '../types';
import {
  capitalizeNewsLabel,
  estimateNewsReadMinutes,
  formatNewsTime,
  formatRelativeNewsTime,
  getNewsSourceMonogram,
} from '../useNewsFeed';
import { NewsEditorialArtwork } from './NewsEditorialArtwork';

export interface NewsArticleReaderProps {
  item: NewsItem | null;
  title: string;
  body: string;
  palette: NewsPalette;
  mode: 'docked' | 'modal';
  bottomInset?: number;
  onClose: () => void;
}

const FONT_SIZE_STEPS = [15, 17, 19.5] as const;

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
    onClose,
  }) {
    const [fontStepIdx, setFontStepIdx] = useState(1);

    const cycleFontSize = useCallback(() => {
      setFontStepIdx((idx) => (idx + 1) % FONT_SIZE_STEPS.length);
    }, []);

    if (!item) return null;

    const bodyFontSize = FONT_SIZE_STEPS[fontStepIdx];
    const bodyLineHeight = Math.round(bodyFontSize * 1.68);
    const categoryLabel = capitalizeNewsLabel(item.category);
    const categoryTone = getNewsCategoryTone(item.category, palette.isDark);
    const sourceLabel = item.source || 'Market Wire';
    const sourceMonogram = getNewsSourceMonogram(sourceLabel);
    const sourceTone = getNewsSourceTone(sourceLabel, palette.isDark);
    const exactTime = formatNewsTime(item.publishedAt);
    const relativeTime = formatRelativeNewsTime(item.publishedAt);
    const readMinutes = estimateNewsReadMinutes(body || title);

    const readerInner = (
      <View
        style={[
          mode === 'docked' ? styles.dockedRoot : styles.modalSheetCard,
          {
            backgroundColor: palette.surfaceReader,
            borderColor: palette.borderDivider,
            paddingBottom: mode === 'modal' ? Math.max(bottomInset, 16) : 14,
          },
        ]}
      >
        {mode === 'modal' ? (
          <View style={styles.dragHandleWrap}>
            <View
              style={[
                styles.dragHandle,
                { backgroundColor: palette.borderCard },
              ]}
            />
          </View>
        ) : null}

        {/* Google News Clean Top Reader Bar */}
        <View style={[styles.topChromeBar, { borderBottomColor: palette.borderDivider }]}>
          <View style={styles.publisherRow}>
            <View
              accessible={false}
              style={[styles.publisherAvatar, { backgroundColor: sourceTone.bg }]}
            >
              <Text style={[styles.publisherAvatarText, { color: sourceTone.fg }]}>
                {sourceMonogram}
              </Text>
            </View>
            <View style={styles.publisherTextCol}>
              <Text
                numberOfLines={1}
                style={[styles.publisherName, { color: palette.textHeadline }]}
              >
                {sourceLabel}
              </Text>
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
          contentContainerStyle={styles.bodyContent}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          showsVerticalScrollIndicator
        >
          <NewsEditorialArtwork
            itemId={item.id}
            category={item.category}
            currency={item.currency}
            source={sourceLabel}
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
              In-app verified plain-text briefing · {sourceLabel}
            </Text>
          </View>
        </ScrollView>
      </View>
    );

    if (mode === 'docked') {
      return readerInner;
    }

    return (
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible
        transparent
        animationType="fade"
        onRequestClose={onClose}
      >
        <View style={styles.modalBackdropWrap}>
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
    gap: 10,
  },
  publisherAvatar: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  publisherAvatarText: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.25,
  },
  publisherTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  publisherName: {
    fontSize: 14,
    fontWeight: '700',
  },
  publisherSub: {
    fontSize: 11.5,
    fontWeight: '400',
  },
  topChromeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  textSizeBtn: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textSizeBtnLabel: {
    fontSize: 13,
    fontWeight: '700',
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
    paddingBottom: 32,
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
    fontSize: 12,
    fontWeight: '600',
  },
  currencyPillText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  titleText: {
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 29,
    letterSpacing: -0.4,
    marginBottom: 10,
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
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  bodyText: {
    fontWeight: '400',
    letterSpacing: 0.05,
  },
  emptyBodyText: {
    fontSize: 15,
    fontStyle: 'italic',
    lineHeight: 22,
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
    fontSize: 12,
    fontWeight: '400',
    flex: 1,
  },
});

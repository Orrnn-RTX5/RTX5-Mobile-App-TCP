import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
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
  MAX_FONT_SIZE_MULTIPLIER,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../../ui/theme/typography';
import { type NewsPalette } from '../newsTheme';
import {
  NEWS_VIEW_TABS,
  type CategoryFilter,
  type NewsCategoryOption,
  type NewsViewFilter,
  type ScopeFilter,
} from '../types';

export interface NewsToolbarProps {
  palette: NewsPalette;
  isTablet: boolean;
  isNarrowPhone: boolean;
  viewFilter: NewsViewFilter;
  scope: ScopeFilter;
  category: CategoryFilter;
  categoryOptions: readonly NewsCategoryOption[];
  selectedSymbol: string | null;
  totalCount: number;
  visibleCount: number;
  unreadCount: number;
  importantCount: number;
  loading: boolean;
  bannerMessage: string | null;
  onSelectViewTab: (tab: NewsViewFilter) => void;
  onSelectScope: (scope: ScopeFilter) => void;
  onSelectCategory: (category: CategoryFilter) => void;
  onRefresh: () => void;
}

type ActivePicker = 'scope' | 'category' | null;

function resolveCategoryIcon(category: string): keyof typeof Ionicons.glyphMap {
  return category === 'all' ? 'layers-outline' : 'pricetag-outline';
}

export const NewsToolbar: React.FC<NewsToolbarProps> = memo(function NewsToolbar({
  palette,
  isTablet,
  isNarrowPhone,
  viewFilter,
  scope,
  category,
  categoryOptions,
  selectedSymbol,
  totalCount,
  visibleCount,
  unreadCount,
  importantCount,
  loading,
  bannerMessage,
  onSelectViewTab,
  onSelectScope,
  onSelectCategory,
  onRefresh,
}) {
  const [activePicker, setActivePicker] = useState<ActivePicker>(null);
  const insets = useSafeAreaInsets();
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!loading) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    const syncVisibility = (state: string) => {
      loop.stop();
      spinAnim.setValue(0);
      if (state === 'active') {
        loop.reset();
        loop.start();
      }
    };
    syncVisibility(AppState.currentState);
    const appStateSub = AppState.addEventListener('change', syncVisibility);
    return () => {
      appStateSub.remove();
      loop.stop();
      spinAnim.setValue(0);
    };
  }, [loading, spinAnim]);

  const spinInterpolation = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const activeCategoryLabel =
    categoryOptions.find((opt) => opt.value === category)?.label ?? 'All';
  const scopePillLabel =
    scope === 'symbol' ? selectedSymbol || 'Symbol' : 'All Markets';
  const liveCategorySummary = categoryOptions
    .filter((opt) => opt.value !== 'all')
    .slice(0, 4)
    .map((opt) => opt.label)
    .join(', ');
  const allMarketsSubtitle = liveCategorySummary
    ? `${totalCount} live stories · ${liveCategorySummary}`
    : `${totalCount} live stories`;

  // Google News–style Material 3 underline view tabs (All | Unread | Important)
  const renderUnderlineTabs = () => (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="News filters"
      style={[
        styles.underlineTabRow,
        !isTablet && {
          borderBottomColor: palette.borderDivider,
          paddingLeft: 16 + insets.left,
          paddingRight: 16 + insets.right,
        },
        isTablet && styles.underlineTabRowTablet,
      ]}
    >
      {NEWS_VIEW_TABS.map((tab) => {
        const selected = viewFilter === tab.id;
        const badgeValue =
          tab.id === 'unread'
            ? unreadCount
            : tab.id === 'important'
              ? importantCount
              : null;

        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.label}
            latencyLabel={`news.tab.${tab.id}`}
            onPress={() => onSelectViewTab(tab.id)}
            style={[styles.underlineTabBtn, isTablet && styles.underlineTabBtnTablet]}
          >
            <View style={styles.underlineTabInner}>
              {tab.id === 'important' ? (
                <Ionicons
                  name={selected ? 'star' : 'star-outline'}
                  size={13}
                  color={selected ? palette.accentBrand : palette.textSecondary}
                />
              ) : null}
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={[
                  styles.underlineTabText,
                  {
                    color: selected ? palette.accentBrand : palette.textSecondary,
                    fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                  },
                ]}
              >
                {tab.label}
              </Text>
              {badgeValue !== null && badgeValue > 0 ? (
                <Text
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={[
                    styles.underlineTabCount,
                    {
                      color: selected ? palette.accentBrand : palette.textMuted,
                    },
                  ]}
                >
                  {badgeValue}
                </Text>
              ) : null}
            </View>
            {selected ? (
              <View
                accessible={false}
                style={[
                  styles.activeUnderlineIndicator,
                  { backgroundColor: palette.accentBrand },
                ]}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  // Google News Material 3 tonal topic chips (clean borderless filled pills)
  const renderPhoneTopicStrip = () => (
    <ScrollView
      horizontal
      style={styles.topicScroll}
      contentContainerStyle={[
        styles.topicScrollContent,
        {
          paddingLeft: 16 + insets.left,
          paddingRight: 16 + insets.right,
        },
      ]}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News scope: ${scopePillLabel}`}
        latencyLabel="news.filter.scope"
        onPress={() => setActivePicker('scope')}
        style={[
          styles.topicChip,
          {
            backgroundColor:
              scope === 'symbol' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={scope === 'symbol' ? 'locate-outline' : 'globe-outline'}
          size={13.5}
          color={scope === 'symbol' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[
            styles.topicChipText,
            {
              color: scope === 'symbol' ? palette.accentBrand : palette.textHeadline,
              fontWeight: scope === 'symbol' ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
            },
          ]}
        >
          {scopePillLabel}
        </Text>
        <Ionicons
          name="chevron-down"
          size={12.5}
          color={scope === 'symbol' ? palette.accentBrand : palette.textMuted}
        />
      </Pressable>

      <View
        accessible={false}
        style={[styles.topicDivider, { backgroundColor: palette.borderDivider }]}
      />

      {categoryOptions.map((opt) => {
        const selected = category === opt.value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`News category: ${opt.label}`}
            latencyLabel={`news.category.${opt.value}`}
            onPress={() => onSelectCategory(opt.value)}
            style={[
              styles.topicChip,
              {
                backgroundColor: selected
                  ? palette.surfaceChipActive
                  : palette.surfaceChipIdle,
              },
            ]}
          >
            {selected ? (
              <Ionicons name="checkmark" size={13} color={palette.accentBrand} />
            ) : null}
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              style={[
                styles.topicChipText,
                {
                  color: selected ? palette.accentBrand : palette.textSecondary,
                  fontWeight: selected ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );

  const renderTabletControls = () => (
    <View style={styles.tabletControlsRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News scope: ${scopePillLabel}`}
        latencyLabel="news.filter.scope"
        onPress={() => setActivePicker('scope')}
        style={[
          styles.tabletSelectPill,
          {
            backgroundColor:
              scope === 'symbol' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={scope === 'symbol' ? 'locate-outline' : 'globe-outline'}
          size={13}
          color={scope === 'symbol' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[
            styles.tabletSelectPillText,
            { color: scope === 'symbol' ? palette.accentBrand : palette.textHeadline },
          ]}
        >
          {scopePillLabel}
        </Text>
        <Ionicons name="chevron-down" size={12} color={palette.textMuted} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News category: ${activeCategoryLabel}`}
        latencyLabel="news.filter.category"
        onPress={() => setActivePicker('category')}
        style={[
          styles.tabletSelectPill,
          {
            backgroundColor:
              category !== 'all' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={resolveCategoryIcon(category)}
          size={13}
          color={category !== 'all' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[
            styles.tabletSelectPillText,
            { color: category !== 'all' ? palette.accentBrand : palette.textHeadline },
          ]}
        >
          {activeCategoryLabel}
        </Text>
        <Ionicons name="chevron-down" size={12} color={palette.textMuted} />
      </Pressable>

      {!isNarrowPhone ? (
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.recordCount, { color: palette.textMuted }]}
        >
          {visibleCount} stories
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh"
        accessibilityState={{ disabled: loading }}
        disabled={loading}
        latencyLabel="news.toolbar.refresh"
        onPress={onRefresh}
        style={[
          styles.tabletRefreshBtn,
          {
            backgroundColor: palette.surfaceChipIdle,
            opacity: loading ? 0.55 : 1,
          },
        ]}
      >
        <Animated.View style={{ transform: [{ rotate: spinInterpolation }] }}>
          <Ionicons name="refresh" size={13.5} color={palette.textHeadline} />
        </Animated.View>
        <Text
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.tabletRefreshText, { color: palette.textHeadline }]}
        >
          {loading ? 'Syncing…' : 'Refresh'}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <>
      <View
        style={[
          styles.toolbarRoot,
          {
            backgroundColor: palette.surfaceHeader,
            borderBottomColor: palette.borderDivider,
          },
        ]}
      >
        {isTablet ? (
          <View
            style={[
              styles.tabletBar,
              {
                paddingLeft: 16 + insets.left,
                paddingRight: 16 + insets.right,
              },
            ]}
          >
            {renderUnderlineTabs()}
            {renderTabletControls()}
          </View>
        ) : (
          <View>
            {renderUnderlineTabs()}
            {renderPhoneTopicStrip()}
          </View>
        )}

        {/* Non-blocking stale-while-error warning banner */}
        {bannerMessage ? (
          <Pressable
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            accessibilityLabel={`${bannerMessage}. Tap to retry.`}
            latencyLabel="news.banner.retry"
            onPress={onRefresh}
            style={[
              styles.warningBanner,
              {
                backgroundColor: palette.warningBannerBg,
                borderTopColor: palette.importantBorder,
                paddingLeft: 16 + insets.left,
                paddingRight: 16 + insets.right,
              },
            ]}
          >
            <Ionicons name="warning-outline" size={14} color={palette.warningBanner} />
            <Text
              numberOfLines={2}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              style={[styles.warningBannerText, { color: palette.warningBanner }]}
            >
              {bannerMessage}
            </Text>
            <Text
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              style={[styles.warningRetryText, { color: palette.warningBanner }]}
            >
              Retry
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Material 3 Scope / Category Bottom Sheet Picker */}
      {activePicker !== null ? (
        <Modal
          {...OVERLAY_MODAL_PROPS}
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setActivePicker(null)}
        >
          <View style={styles.modalRoot}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close filter picker"
              style={styles.modalBackdrop}
              onPress={() => setActivePicker(null)}
            />
            <View
              style={[
                styles.pickerCard,
                {
                  backgroundColor: palette.surfaceReader,
                  borderColor: palette.borderCard,
                  paddingBottom: Math.max(24, insets.bottom + 12),
                  paddingLeft: insets.left,
                  paddingRight: insets.right,
                },
              ]}
            >
              <View style={styles.pickerHandleWrap}>
                <View
                  style={[
                    styles.pickerHandle,
                    { backgroundColor: palette.borderCard },
                  ]}
                />
              </View>

              <View style={[styles.pickerHeader, { borderBottomColor: palette.borderDivider }]}>
                <Text style={[styles.pickerTitle, { color: palette.textHeadline }]}>
                  {activePicker === 'scope' ? 'Edition & Scope' : 'Market Topic'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setActivePicker(null)}
                  hitSlop={10}
                  style={styles.pickerCloseBtn}
                >
                  <Ionicons name="close" size={20} color={palette.textSecondary} />
                </Pressable>
              </View>

              <ScrollView
                style={styles.pickerList}
                contentContainerStyle={styles.pickerListContent}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
              >
                {activePicker === 'scope'
                  ? (
                      [
                        {
                          value: 'all' as const,
                          icon: 'globe-outline' as const,
                          label: 'All Markets',
                          subtitle: allMarketsSubtitle,
                        },
                        {
                          value: 'symbol' as const,
                          icon: 'locate-outline' as const,
                          label: selectedSymbol
                            ? `Active Chart (${selectedSymbol})`
                            : 'Current Symbol',
                          subtitle: selectedSymbol
                            ? `Focus headlines on ${selectedSymbol} currencies`
                            : 'Filter stories to your active chart symbol',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = scope === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          latencyLabel={`news.scope.${opt.value}`}
                          onPress={() => {
                            onSelectScope(opt.value);
                            setActivePicker(null);
                          }}
                          style={[
                            styles.pickerRow,
                            {
                              backgroundColor: selected
                                ? palette.surfaceChipActive
                                : 'transparent',
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.pickerRowIconBox,
                              {
                                backgroundColor: selected
                                  ? palette.accentBrand
                                  : palette.surfaceChipIdle,
                              },
                            ]}
                          >
                            <Ionicons
                              name={opt.icon}
                              size={16}
                              color={selected ? (palette.isDark ? '#131314' : '#ffffff') : palette.textSecondary}
                            />
                          </View>
                          <View style={styles.pickerRowTextCol}>
                            <Text
                              style={[
                                styles.pickerRowTitle,
                                {
                                  color: selected
                                    ? palette.accentBrand
                                    : palette.textHeadline,
                                  fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                            <Text style={[styles.pickerRowSub, { color: palette.textSecondary }]}>
                              {opt.subtitle}
                            </Text>
                          </View>
                          {selected ? (
                            <Ionicons
                              name="checkmark"
                              size={20}
                              color={palette.accentBrand}
                            />
                          ) : null}
                        </Pressable>
                      );
                    })
                  : categoryOptions.map((opt) => {
                      const selected = category === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          latencyLabel={`news.category.${opt.value}`}
                          onPress={() => {
                            onSelectCategory(opt.value);
                            setActivePicker(null);
                          }}
                          style={[
                            styles.pickerRow,
                            {
                              backgroundColor: selected
                                ? palette.surfaceChipActive
                                : 'transparent',
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.pickerRowIconBox,
                              {
                                backgroundColor: selected
                                  ? palette.accentBrand
                                  : palette.surfaceChipIdle,
                              },
                            ]}
                          >
                            <Ionicons
                              name={resolveCategoryIcon(opt.value)}
                              size={16}
                              color={selected ? (palette.isDark ? '#131314' : '#ffffff') : palette.textSecondary}
                            />
                          </View>
                          <View style={styles.pickerRowTextCol}>
                            <Text
                              style={[
                                styles.pickerRowTitle,
                                {
                                  color: selected
                                    ? palette.accentBrand
                                    : palette.textHeadline,
                                  fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                          </View>
                          {selected ? (
                            <Ionicons
                              name="checkmark"
                              size={20}
                              color={palette.accentBrand}
                            />
                          ) : null}
                        </Pressable>
                      );
                    })}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  toolbarRoot: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabletBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 12,
  },
  underlineTabRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 40,
  },
  underlineTabRowTablet: {
    paddingHorizontal: 0,
    borderBottomWidth: 0,
    minHeight: 44,
    gap: 6,
  },
  underlineTabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  underlineTabBtnTablet: {
    flex: 0,
    paddingHorizontal: 14,
  },
  underlineTabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  underlineTabText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },
  underlineTabCount: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  activeUnderlineIndicator: {
    position: 'absolute',
    bottom: 0,
    height: 2.5,
    minWidth: 44,
    width: '54%',
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  topicScroll: {
    flexGrow: 0,
  },
  topicScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  topicChip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    gap: 5,
  },
  topicChipText: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },
  topicDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  tabletControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  tabletSelectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 8,
    gap: 5,
    maxWidth: 164,
  },
  tabletSelectPillText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  recordCount: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    paddingHorizontal: 4,
    ...TEXT_METRICS,
  },
  tabletRefreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 8,
    gap: 5,
  },
  tabletRefreshText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  warningBannerText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    flex: 1,
    ...TEXT_METRICS,
  },
  warningRetryText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.54)',
  },
  pickerCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: '62%',
    paddingBottom: 24,
  },
  pickerHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  pickerHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTitle: {
    fontSize: FONT_SIZE.titleSm,
    lineHeight: LINE_HEIGHT.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    ...TEXT_METRICS,
  },
  pickerCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerList: {
    flexGrow: 0,
  },
  pickerListContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 4,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 12,
  },
  pickerRowIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pickerRowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pickerRowTitle: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    ...TEXT_METRICS,
  },
  pickerRowSub: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
});
